/**
 * 生产服务端单文件打包脚本（ADR-0116 / D-317）。
 *
 * 参考 `apps/desktop/scripts/build-kernel.mjs`：用 esbuild 把
 * `apps/studio/scripts/kernel-entry.mjs` 及其全部工作区内核依赖打包为单文件
 * `apps/studio/dist-server/server.mjs`，避免生产容器携带 devDependencies 与 Vite。
 *
 * `sharp` 与 `@img/*` 保持 external；传入 `--stage-sharp` 时，会按当前平台/架构
 * 把 pnpm 已锁定安装的 `sharp` 及其运行时依赖 dereference 复制到 `<outDir>/node_modules/`
 * （供 Docker `builder` 阶段产出零 devDependencies 的精简运行时目录）。
 *
 * 产物断言：零仓库绝对路径、零 Vite 引用、保留 external `sharp` 导入、随包复制
 * `preview-samples/images/` 与最小 `package.json`。
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(scriptDir, '..');
const repoRoot = resolve(appDir, '..', '..');
const entry = join(appDir, 'scripts', 'kernel-entry.mjs');
const requireFromScript = createRequire(import.meta.url);

const FORBIDDEN_DEV_PACKAGES = [
  'electron',
  '@playwright/test',
  'typescript',
  'eslint',
  'vitest',
  'vite',
];

function parseArgs(argv) {
  let outDir = join(appDir, 'dist-server');
  let stageSharp = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stage-sharp') {
      stageSharp = true;
    } else if (arg === '--out-dir' && argv[i + 1] !== undefined) {
      outDir = resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg?.startsWith('--out-dir=')) {
      outDir = resolve(process.cwd(), arg.slice('--out-dir='.length));
    } else {
      throw new Error(`未知参数：${String(arg)}（仅支持 --out-dir / --stage-sharp）`);
    }
  }
  return { outDir, stageSharp };
}

function resolvePackageDir(requireFrom, name) {
  let entryPath;
  try {
    entryPath = requireFrom.resolve(name);
  } catch {
    try {
      entryPath = requireFrom.resolve(`${name}/package`);
    } catch {
      entryPath = requireFrom.resolve(`${name}/package.json`);
    }
  }
  let current = dirname(entryPath);
  for (;;) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error(`找不到包根：${name}`);
    }
    current = parent;
  }
}

function readPackageJson(pkgDir) {
  return JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
}

function targetSharpOptionalDeps(platform, arch) {
  if (platform === 'win32') {
    return [`@img/sharp-win32-${arch}`];
  }
  if (platform === 'darwin') {
    return [`@img/sharp-darwin-${arch}`, `@img/sharp-libvips-darwin-${arch}`];
  }
  if (platform === 'linux') {
    const header = process.report?.getReport?.()?.header;
    const isGlibc = typeof header?.glibcVersionRuntime === 'string';
    const prefix = isGlibc ? 'linux' : 'linuxmusl';
    return [`@img/sharp-${prefix}-${arch}`, `@img/sharp-libvips-${prefix}-${arch}`];
  }
  throw new Error(`不支持的 sharp 目标平台：${platform}-${arch}`);
}

function findFilesRecursive(dir, predicate) {
  const hits = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      hits.push(...findFilesRecursive(full, predicate));
    } else if (predicate(entry.name)) {
      hits.push(full);
    }
  }
  return hits;
}

function directorySize(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    total += entry.isDirectory() ? directorySize(full) : statSync(full).size;
  }
  return total;
}

function stageSharpRuntime(outDir) {
  const requireFromMedia = createRequire(join(repoRoot, 'packages', 'media', 'package.json'));
  const targetModulesDir = join(outDir, 'node_modules');
  rmSync(targetModulesDir, { recursive: true, force: true });

  const sharpDir = resolvePackageDir(requireFromMedia, 'sharp');
  const queue = [{ name: 'sharp', dir: sharpDir }];
  const staged = new Set();

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || staged.has(current.name)) {
      continue;
    }
    staged.add(current.name);

    const dest = join(targetModulesDir, current.name);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(current.dir, dest, { recursive: true, dereference: true });

    const req = createRequire(join(current.dir, 'package.json'));
    const pkg = readPackageJson(current.dir);
    for (const depName of Object.keys(pkg.dependencies ?? {})) {
      if (!staged.has(depName)) {
        queue.push({ name: depName, dir: resolvePackageDir(req, depName) });
      }
    }
    if (current.name === 'sharp') {
      const candidates = targetSharpOptionalDeps(process.platform, process.arch);
      for (const optName of candidates) {
        if (staged.has(optName)) {
          continue;
        }
        try {
          queue.push({ name: optName, dir: resolvePackageDir(req, optName) });
        } catch {
          // 可选依赖若未安装则由后续 .node 存在性断言统一拦截。
        }
      }
    }
  }

  const imgDir = join(targetModulesDir, '@img');
  if (!existsSync(imgDir)) {
    throw new Error(`sharp 原生目录缺失：${imgDir}`);
  }
  const nodeBinaries = findFilesRecursive(imgDir, (name) => name.endsWith('.node'));
  if (nodeBinaries.length === 0) {
    throw new Error(`sharp 原生 .node 模块缺失：${imgDir}`);
  }
  for (const forbidden of FORBIDDEN_DEV_PACKAGES) {
    if (existsSync(join(targetModulesDir, forbidden))) {
      throw new Error(`精简运行时目录意外包含开发依赖：${forbidden}`);
    }
  }

  const totalBytes = directorySize(targetModulesDir);
  process.stdout.write(
    `server sharp runtime (${process.platform}-${process.arch}): ${targetModulesDir} (${(totalBytes / 1024 / 1024).toFixed(2)} MB, ${String(staged.size)} packages)\n`,
  );
}

const { outDir, stageSharp } = parseArgs(process.argv.slice(2));
const outfile = join(outDir, 'server.mjs');

rmSync(outDir, { recursive: true, force: true });

await build({
  absWorkingDir: repoRoot,
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  conditions: ['@psb/source'],
  external: ['sharp', '@img/*'],
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
  charset: 'utf8',
  // CJS 依赖（yaml 等）在 ESM 产物里会走 __require；注入一个真实 require。
  // 必须起别名：产物里已有 `createRequire` 的具名导入。
  banner: {
    js: "import { createRequire as __psbCreateRequire } from 'node:module';const require = __psbCreateRequire(import.meta.url);",
  },
});

const text = readFileSync(outfile, 'utf8');
const failures = [];
const normalizedRepoRoot = repoRoot.replaceAll('\\', '/');
const isSingleSegmentPosixRoot =
  normalizedRepoRoot.startsWith('/') && normalizedRepoRoot.split('/').filter(Boolean).length < 2;
const rawNeedles = isSingleSegmentPosixRoot
  ? [
      `${normalizedRepoRoot}/apps/`,
      `${normalizedRepoRoot}/packages/`,
      `${repoRoot}\\apps\\`,
      `${repoRoot}\\packages\\`,
    ]
  : [repoRoot, normalizedRepoRoot, normalizedRepoRoot.toLowerCase()];
const lowerText = text.toLowerCase();
for (const needle of new Set(rawNeedles)) {
  if (lowerText.includes(needle.toLowerCase())) {
    failures.push(`产物含仓库绝对路径：${needle}`);
  }
}
for (const needle of [
  "import('vite')",
  'import("vite")',
  'from "vite"',
  "from 'vite'",
  'require("vite")',
  "require('vite')",
]) {
  if (text.includes(needle)) {
    failures.push(`产物含 Vite 依赖：${needle}`);
  }
}
if (!/from ["']sharp["']/u.test(text)) {
  failures.push('产物没有保留 external 的 sharp 导入');
}
if (failures.length > 0) {
  rmSync(outDir, { recursive: true, force: true });
  throw new Error(failures.join('\n'));
}

// skill-cli 在模块加载时通过 `require('../package.json')` 读取版本；Docker 布局中
// `server.mjs` 位于 `/app/server/server.mjs`，将此最小清单复制到 `/app/package.json`。
const skillCli = requireFromScript(join(repoRoot, 'packages', 'skill-cli', 'package.json'));
writeFileSync(
  join(outDir, 'package.json'),
  `${JSON.stringify({ name: '@psb/skill-cli', version: skillCli.version }, null, 2)}\n`,
  'utf8',
);

// preview-samples/catalog.ts 按 `dirname(fileURLToPath(import.meta.url))/images` 读取内置样片。
const previewImagesSrc = join(appDir, 'src', 'server', 'preview-samples', 'images');
const previewImagesDst = join(outDir, 'images');
const previewImages = readdirSync(previewImagesSrc).filter((name) => name.endsWith('.webp'));
if (previewImages.length === 0) {
  rmSync(outDir, { recursive: true, force: true });
  throw new Error(`预览样本图片目录为空：${previewImagesSrc}`);
}
cpSync(previewImagesSrc, previewImagesDst, { recursive: true });

if (stageSharp) {
  stageSharpRuntime(outDir);
}

const size = statSync(outfile).size;
process.stdout.write(`server bundle: ${outfile} (${(size / 1024 / 1024).toFixed(2)} MB)\n`);
process.stdout.write(
  `server preview images: ${previewImagesDst} (${String(previewImages.length)} files)\n`,
);
