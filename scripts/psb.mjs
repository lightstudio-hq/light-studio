/**
 * 源码方式运行 `psb`（F1-01）。
 *
 * 为什么要有它：仓库里没有 tsx / ts-node，Node 原生 `--experimental-transform-types`
 * 又解析不了内部的 `./deps.js` → `deps.ts`，所以 README 的源码命令必须先打包再启动。
 * 打包配置与 `apps/desktop/scripts/build-kernel.mjs` 同语义；区别只是这里打的是
 * `skill-cli` 的 CLI 入口，产物放在 `packages/skill-cli/dist/cli.mjs`，让 `deps.ts`
 * 的 `../package.json` 正好指到真实的 `packages/skill-cli/package.json`。
 *
 * 不做增量缓存：源码命令必须跑当前源码，宁可每次多花一次 esbuild。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(repoRoot, 'packages', 'skill-cli', 'src', 'cli.ts');
const outfile = join(repoRoot, 'packages', 'skill-cli', 'dist', 'cli.mjs');
const invocationCwd = process.env.INIT_CWD ?? process.cwd();
/**
 * `sharp` 是原生依赖，不能打进 bundle；它的真实位置在 `packages/media` 的
 * pnpm 依赖树里，仓库根不一定解析得到。把导入改写成绝对路径并保持 external，
 * 既不改 lockfile，也不在 `dist/` 里造 node_modules。
 */
const requireFromMedia = createRequire(join(repoRoot, 'packages', 'media', 'package.json'));
const sharpEntry = requireFromMedia.resolve('sharp');

try {
  mkdirSync(dirname(outfile), { recursive: true });
  await build({
    absWorkingDir: repoRoot,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    conditions: ['@psb/source'],
    external: ['@img/*'],
    plugins: [
      {
        name: 'psb-external-sharp',
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /^sharp$/ }, () => ({
            path: pathToFileURL(sharpEntry).href,
            external: true,
          }));
        },
      },
    ],
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'warning',
    charset: 'utf8',
    banner: {
      js: "import { createRequire as __psbCreateRequire } from 'node:module';const require = __psbCreateRequire(import.meta.url);",
    },
  });
} catch (error) {
  process.stderr.write(`psb: 源码启动器构建失败：${String(error)}\n`);
  process.exit(5);
}

/**
 * pnpm 执行脚本时子进程 cwd 是仓库根，而用户输入的相对路径以调用目录为准。
 * `--root` 恒为路径；`--assets` 只在 `init` 上是目录，`content work create` 上是素材 id
 * （ADR-0037 §2.3 ③），不能一并当路径改写。其余 argv 原样透传。
 */
function toInvocationPath(value) {
  return isAbsolute(value) ? value : resolve(invocationCwd, value);
}

/** 取第一个位置参数（命令名）；跳过全局选项及其取值，避免把 `--root` 的值当命令。 */
const GLOBAL_VALUE_OPTIONS = new Set(['--root', '--session', '--wait']);

function commandOf(argv) {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (GLOBAL_VALUE_OPTIONS.has(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith('--')) {
      continue;
    }
    return token;
  }
  return undefined;
}

function rewritePathArgs(argv) {
  const command = commandOf(argv);
  const out = [...argv];
  for (let index = 0; index < out.length; index += 1) {
    const isPathOption =
      out[index] === '--root' ||
      (command === 'init' && out[index] === '--assets') ||
      (command === 'export' && out[index] === '--out') ||
      (command === 'link' && out[index] === '--modules');
    if (isPathOption) {
      const value = out[index + 1];
      if (value !== undefined && !value.startsWith('--')) {
        out[index + 1] = toInvocationPath(value);
        index += 1;
      }
    }
  }
  return out;
}

const result = spawnSync(process.execPath, [outfile, ...rewritePathArgs(process.argv.slice(2))], {
  cwd: repoRoot,
  stdio: 'inherit',
  env: process.env,
});

if (result.error !== undefined) {
  process.stderr.write(`psb: 无法启动 CLI：${String(result.error)}\n`);
  process.exit(5);
}
process.exit(result.status ?? 1);
