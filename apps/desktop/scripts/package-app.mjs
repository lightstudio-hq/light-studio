/**
 * 打包外壳（Wave 10 / S1 + C4-Mac）：把 electron-builder 的输出改到
 * `release/<version>-<shortSha>/`，不再覆盖上一次构建。
 *
 * 参数支持 `--dir` 与 `--arch <x64|arm64>`（也可通过环境变量 `PSB_TARGET_ARCH` 传入）。
 * Windows 与 macOS 共用本脚本，并在打包后校验随包资源闭包与生成 `manifest.json`。
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderMarkdown, writeManifest } from './release-manifest.mjs';
import { resolveReleaseDir } from './release-env.mjs';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(APP_DIR, '..', '..');

let dirOnly = false;
let targetArch =
  process.env.PSB_TARGET_ARCH?.trim() || (process.platform === 'win32' ? 'x64' : process.arch);

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--dir') {
    dirOnly = true;
  } else if (arg === '--arch' && argv[i + 1] !== undefined) {
    targetArch = argv[++i];
  } else if (arg?.startsWith('--arch=')) {
    targetArch = arg.slice('--arch='.length);
  } else {
    console.error(`未知参数：${String(arg)}（只接受 --dir 与 --arch <x64|arm64>）`);
    process.exit(2);
  }
}

if (targetArch !== 'x64' && targetArch !== 'arm64') {
  console.error(`不支持的架构：${targetArch}（只支持 x64 或 arm64）`);
  process.exit(2);
}

const release = resolveReleaseDir({ appDir: APP_DIR, repoRoot: REPO_ROOT });
const require = createRequire(join(REPO_ROOT, 'package.json'));
const builderCli = require.resolve('electron-builder/cli.js');
// 宿主索引器可能锁住解压目录里的 default_app.asar，导致 electron-builder 的
// `win-unpacked.tmp -> win-unpacked` 重命名报 EPERM。此变量可指向一份已解压、
// 已做与 electron-builder 相同清理的 Electron 目录；默认不设，仍走官方下载解压。
const electronDist = process.env.PSB_ELECTRON_DIST?.trim();

console.log(
  `[package] releaseId=${release.releaseId} platform=${process.platform} arch=${targetArch}`,
);
console.log(`[package] 输出目录：${release.dir}`);
if (electronDist !== undefined && electronDist.length > 0) {
  console.log(`[package] electronDist=${resolve(electronDist)}`);
}

if (process.platform === 'darwin') {
  const sourcePsbBin = join(APP_DIR, 'resources', 'bin', 'psb');
  if (existsSync(sourcePsbBin)) {
    chmodSync(sourcePsbBin, 0o755);
  }
}

const builderArgs = [builderCli, `--config.directories.output=${release.dir}`, '--publish=never'];
if (process.platform === 'darwin') {
  builderArgs.push('--mac', `--${targetArch}`);
} else if (process.platform === 'win32') {
  builderArgs.push('--win', `--${targetArch}`);
}
if (electronDist !== undefined && electronDist.length > 0) {
  builderArgs.push(`--config.electronDist=${resolve(electronDist)}`);
}
if (dirOnly) {
  builderArgs.push('--dir');
}

const result = spawnSync(process.execPath, builderArgs, {
  cwd: APP_DIR,
  stdio: 'inherit',
  env: process.env,
});

if (result.error !== undefined) {
  console.error(`[package] 启动 electron-builder 失败：${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`[package] electron-builder 退出码 ${String(result.status)}`);
  process.exit(result.status ?? 1);
}

const PREVIEW_SAMPLE_IMAGES = [
  'compare-after.webp',
  'compare-before.webp',
  'landscape-01.webp',
  'landscape-02.webp',
  'portrait-01.webp',
  'portrait-02.webp',
  'square-01.webp',
  'wide-01.webp',
];

function requiredResourcesForPlatform() {
  if (process.platform === 'darwin') {
    const macUnpacked = targetArch === 'arm64' ? 'mac-arm64' : 'mac';
    const resourcesRoot = join(
      release.dir,
      macUnpacked,
      'LightStudio.app',
      'Contents',
      'Resources',
    );
    const appBinary = join(
      release.dir,
      macUnpacked,
      'LightStudio.app',
      'Contents',
      'MacOS',
      'LightStudio',
    );
    const psbBin = join(resourcesRoot, 'bin', 'psb');
    if (existsSync(psbBin)) {
      const mode = statSync(psbBin).mode;
      if ((mode & 0o111) === 0) {
        console.error(`[package] macOS psb CLI launcher is missing executable bit: ${psbBin}`);
        process.exit(1);
      }
    }
    return [
      appBinary,
      join(resourcesRoot, 'kernel', 'server.mjs'),
      join(
        resourcesRoot,
        'kernel',
        'node_modules',
        '@img',
        `sharp-darwin-${targetArch}`,
        'package.json',
      ),
      join(
        resourcesRoot,
        'kernel',
        'node_modules',
        '@img',
        `sharp-libvips-darwin-${targetArch}`,
        'package.json',
      ),
      ...PREVIEW_SAMPLE_IMAGES.map((fileName) => join(resourcesRoot, 'kernel', 'images', fileName)),
      join(resourcesRoot, 'ui', 'index.html'),
      psbBin,
      join(resourcesRoot, 'runtime-vendors', 'three', 'three.min.js'),
      join(resourcesRoot, 'runtime-vendors', 'three', 'LICENSE.txt'),
      join(resourcesRoot, 'LICENSE'),
      join(resourcesRoot, 'THIRD-PARTY-NOTICES.md'),
    ];
  }

  return [
    join(release.dir, 'win-unpacked', 'resources', 'git', 'cmd', 'git.exe'),
    join(release.dir, 'win-unpacked', 'resources', 'git', 'LICENSE.txt'),
    join(release.dir, 'win-unpacked', 'resources', 'git', 'THIRD-PARTY-NOTICES.txt'),
    join(release.dir, 'win-unpacked', 'resources', 'kernel', 'server.mjs'),
    ...PREVIEW_SAMPLE_IMAGES.map((fileName) =>
      join(release.dir, 'win-unpacked', 'resources', 'kernel', 'images', fileName),
    ),
    join(release.dir, 'win-unpacked', 'resources', 'ui', 'index.html'),
    join(release.dir, 'win-unpacked', 'resources', 'bin', 'psb.cmd'),
    join(release.dir, 'win-unpacked', 'resources', 'runtime-vendors', 'three', 'three.min.js'),
    join(release.dir, 'win-unpacked', 'resources', 'runtime-vendors', 'three', 'LICENSE.txt'),
    join(release.dir, 'win-unpacked', 'resources', 'LICENSE'),
    join(release.dir, 'win-unpacked', 'resources', 'THIRD-PARTY-NOTICES.md'),
  ];
}

// 打包后必须存在的随包资源：缺任一即构建失败（不做「先发出再说」）。
const REQUIRED_RESOURCES = requiredResourcesForPlatform();
const missingResources = REQUIRED_RESOURCES.filter((file) => !existsSync(file));
if (missingResources.length > 0) {
  console.error(`[package] 打包产物缺少随包资源 ${String(missingResources.length)} 项：`);
  for (const file of missingResources) {
    console.error(`  - ${file}`);
  }
  process.exit(1);
}

if (!dirOnly) {
  const manifestResult = await writeManifest({
    releaseDir: release.dir,
    appDir: APP_DIR,
    repoRoot: REPO_ROOT,
    platform: process.platform === 'darwin' ? 'darwin' : 'win32',
    arch: targetArch,
  });
  if (!manifestResult.ok) {
    console.error(`[package] 产物清单失败，缺少 ${String(manifestResult.missing.length)} 件：`);
    for (const file of manifestResult.missing) {
      console.error(`  - ${file}`);
    }
    process.exit(1);
  }
  console.log(renderMarkdown(manifestResult.manifest));
  console.log(`[package] 清单：${join(release.dir, 'manifest.json')}`);
}

console.log(`[package] 完成，输出目录：${release.dir}`);
