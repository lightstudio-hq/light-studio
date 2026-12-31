/**
 * 构建收尾：把 `src/preload.cjs`、启动页三件套与本地 SIL OFL 字体拷进 dist（preload 不能是 TS——沙箱
 * 不走 Node 的类型剥离，见 ADR-0028 执行记录；tsc 只管 src 下的 .ts，CJS/HTML/JS/CSS/WOFF2
 * 在这里随产物同步）。
 */
import { copyFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAUNCHER_ASSETS = ['launcher.html', 'launcher.js', 'launcher.css'];
export const LAUNCHER_FONTS = [
  'PlusJakartaSans-Latin-VF.woff2',
  'PlusJakartaSans-LatinExt-VF.woff2',
  'JetBrainsMono-Latin-VF.woff2',
];

function isNonEmptyFile(filePath) {
  if (!existsSync(filePath)) {
    return false;
  }
  try {
    const info = statSync(filePath);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function canonicalPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

export function syncDesktopAssets(options = {}) {
  const appDir = resolve(options.appDir ?? fileURLToPath(new URL('..', import.meta.url)));
  const repoRoot = resolve(options.repoRoot ?? resolve(appDir, '..', '..'));
  const srcDir = join(appDir, 'src');
  const distDir = join(appDir, 'dist');
  const uiKitFontsDir = join(repoRoot, 'packages', 'ui-kit', 'src', 'assets', 'fonts');
  const srcFontsDir = join(srcDir, 'fonts');
  const distFontsDir = join(distDir, 'fonts');

  mkdirSync(distDir, { recursive: true });
  mkdirSync(srcFontsDir, { recursive: true });
  mkdirSync(distFontsDir, { recursive: true });

  const staticAssets = ['preload.cjs', ...LAUNCHER_ASSETS];
  for (const asset of staticAssets) {
    const srcPath = join(srcDir, asset);
    if (!isNonEmptyFile(srcPath)) {
      throw new Error(`Missing or empty desktop asset: ${srcPath}`);
    }
    copyFileSync(srcPath, join(distDir, asset));
  }

  for (const fontFile of LAUNCHER_FONTS) {
    const srcFontPath = join(srcFontsDir, fontFile);
    if (!isNonEmptyFile(srcFontPath)) {
      const uiKitFontPath = join(uiKitFontsDir, fontFile);
      if (!isNonEmptyFile(uiKitFontPath)) {
        throw new Error(
          `Missing or empty launcher font "${fontFile}". Checked:\n  - ${srcFontPath}\n  - ${uiKitFontPath}`,
        );
      }
      copyFileSync(uiKitFontPath, srcFontPath);
    }
    copyFileSync(srcFontPath, join(distFontsDir, fontFile));
  }
}

const currentScriptPath = canonicalPath(fileURLToPath(import.meta.url));
const invokedPath =
  typeof process.argv[1] === 'string' && process.argv[1].length > 0
    ? canonicalPath(process.argv[1])
    : '';
const isMainModule =
  invokedPath !== '' &&
  (process.platform === 'win32'
    ? invokedPath.toLowerCase() === currentScriptPath.toLowerCase()
    : invokedPath === currentScriptPath);

if (isMainModule) {
  syncDesktopAssets();
}
