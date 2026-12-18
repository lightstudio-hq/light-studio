/**
 * 生产环境的 `KernelDeps`（`types.ts` 里定义的外部事实）。
 *
 * 单独成文件的原因：`cli.ts` 带 shebang 与顶层 `await`，被测试或其他包 `import` 时会
 * 立刻执行；把「造依赖」抽出来，`main` 就能在测试里用假 deps 驱动，不需要启动进程。
 *
 * 内置模板根仅作显式覆盖（ADR-0101 / D-302 退役内置 v1 预设后，生产默认不提供内置模板根，
 * 仅当设置 `PSB_BUILTIN_TEMPLATES` 时启用）；开发或测试按需传入。
 */

import { createRequire } from 'node:module';
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import type { KernelDeps } from './types.js';
import { createUlid } from './ulid.js';
import { resolveVisualCaptureProvider } from './visual-audit/capture.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { version: string };

/** `psb` 自身版本（进信封 `cli.version` 与锁记录 `appVersion`）。 */
export const PSB_VERSION: string = pkg.version;

/** 环境变量名：内置模板根（见文件头）。 */
export const BUILTIN_TEMPLATES_ENV = 'PSB_BUILTIN_TEMPLATES';

/** 环境变量名：离线运行时厂商脚本根（如 `apps/site-runtime/runtime-vendors`）。 */
export const RUNTIME_VENDORS_ENV = 'PSB_RUNTIME_VENDORS';

/**
 * 生产依赖。
 *
 * `overrides` 只用于测试替换其中几项（时钟、id、stdout），其余保持真实行为——
 * 这样「测试驱动的是同一个入口」而不是另一套实现。
 */
export function systemDeps(overrides: Partial<KernelDeps> = {}): KernelDeps {
  const cwd = process.cwd();
  const rawBuiltinTemplates = process.env[BUILTIN_TEMPLATES_ENV];
  const builtinTemplatesDir =
    typeof rawBuiltinTemplates === 'string' && rawBuiltinTemplates.length > 0
      ? rawBuiltinTemplates
      : undefined;
  const familyDirectory =
    process.env.PSB_PRODUCTION_STYLE_FAMILIES ??
    join(cwd, 'apps', 'site-runtime', 'style-families');
  let productionStyleFamilyRoots: string[] = [];
  if (existsSync(familyDirectory)) {
    productionStyleFamilyRoots = readdirSync(familyDirectory, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && existsSync(join(familyDirectory, entry.name, 'family.json')),
      )
      .map((entry) => join(familyDirectory, entry.name))
      .sort();
  }

  const vendorDirectory =
    process.env[RUNTIME_VENDORS_ENV] ?? join(cwd, 'apps', 'site-runtime', 'runtime-vendors');
  const runtimeVendorRoots: string[] = existsSync(vendorDirectory) ? [vendorDirectory] : [];

  const env = overrides.env ?? process.env;
  const visualCaptureProvider =
    overrides.visualCaptureProvider ?? resolveVisualCaptureProvider({ env });

  return {
    version: PSB_VERSION,
    appVersion: PSB_VERSION,
    ...(builtinTemplatesDir === undefined ? {} : { builtinTemplatesDir }),
    productionStyleFamilyRoots,
    runtimeVendorRoots,
    now: () => new Date(),
    newId: () => createUlid(),
    env,
    cwd,
    stdout: (text: string) => {
      process.stdout.write(text);
    },
    stderr: (text: string) => {
      process.stderr.write(text);
    },
    ...overrides,
    visualCaptureProvider,
  };
}
