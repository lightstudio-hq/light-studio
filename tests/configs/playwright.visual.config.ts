/**
 * Playwright 的视觉回归配置（ADR-0047 / D-186；docs/dev/testing.md §4.7）。
 *
 * 与 e2e 分开：只跑 `tests/visual`，固定视口像素比对，不进 `pnpm check`。
 * - 早期 Studio 界面的 5 个旧视觉脚本（shell / pages / editors / site / preview.spec.ts）
 *   及其 40 张基准图、`prepare-project.mjs` 已退役移除。
 * - 默认 `pnpm test:visual` 只跑 `SITE_PRESETS` 对应的公开站视觉基线（`public-site.spec.ts`）：
 *   ADR-0101（D-302）后 `SITE_PRESETS` 仅保留 `editorial-black`（项目名 `site`，主检出端口
 *   `4326`，链接工作树仍沿用 `tests/ports.ts` 派生段 `+4…+11` 槽位，台账口径见
 *   `tests/visual/site-presets.ts` 头注）；`tests/fixtures/typical` →
 *   `tests/.tmp/visual-site-editorial-black`，经 `runBuild` 产出 `dist/<locale>/` 后由
 *   `tests/visual/serve-site.mjs` 静态伺服，命令链挂在 `webServer` 中而非配置顶层（配置模块
 *   会被 worker 再次求值，放顶层会与正在运行的服务争用文件）。
 * - 专项范围开关：`PSB_VISUAL_SCOPE=block-review`（`block-pairing.spec.ts`）与
 *   `PSB_VISUAL_SCOPE=block-runtime`（`block-composed.spec.ts` + `block-runtime-batch.spec.ts`）
 *   保持独立运行；`block-editor.spec.ts`、`block-editor-cost.spec.ts`、`system-font-blocks.spec.ts`
 *   各自使用 `tests/configs/playwright.*.visual.config.ts` 专用配置，不再混入默认 `pnpm test:visual`。
 * - 端口冲突策略：`reuseExistingServer: false`，端口被占时直接失败，不误连别的项目。
 * - 只认 Windows 基线；跨机器字体 / 滚动条差异先查字体栈与视口，不抬阈值掩盖。
 */
import { defineConfig, devices } from '@playwright/test';

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SitePresetFixtures } from '../visual/site-presets.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BLOCK_REVIEW_ONLY = process.env.PSB_VISUAL_SCOPE === 'block-review';
const BLOCK_RUNTIME_ONLY = process.env.PSB_VISUAL_SCOPE === 'block-runtime';
const BLOCK_ONLY = BLOCK_REVIEW_ONLY || BLOCK_RUNTIME_ONLY;
const SITE_PRESETS = BLOCK_ONLY ? [] : (await import('../visual/site-presets.js')).SITE_PRESETS;

/** 公开站项目命名：editorial-black 沿用 S0 起的项目名 `site`，其余 `site-<id>`。 */
const SITE_PROJECT_NAMES: Readonly<Record<string, string>> = {
  'editorial-black': 'site',
};

const siteProjectName = (id: string): string => SITE_PROJECT_NAMES[id] ?? `site-${id}`;

const siteDistDir = (id: string): string =>
  join(REPO_ROOT, 'tests', '.tmp', `visual-site-${id}`, 'dist');

/** 公开站预设 × 1 的静态伺服与构建：同一条命令链，同样不在配置顶层动文件。 */
const siteWebServers = SITE_PRESETS.map((preset) => ({
  command: `node tests/visual/prepare-site.mjs --preset ${preset.id} && node tests/visual/serve-site.mjs --root "${siteDistDir(preset.id)}" --port ${String(preset.port)}`,
  cwd: REPO_ROOT,
  url: `http://127.0.0.1:${String(preset.port)}/zh-CN/`,
  reuseExistingServer: false,
  timeout: 240_000,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const,
}));

const defaultProjects = SITE_PRESETS.map((preset) => ({
  name: siteProjectName(preset.id),
  testMatch: /public-site\.spec\.ts/,
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1366, height: 900 },
    deviceScaleFactor: 1,
    sitePreset: { id: preset.id, port: preset.port },
  },
}));

export default defineConfig<SitePresetFixtures>({
  testDir: '../visual',
  // 基线按调用方给的文件名落到 tests/visual/baselines/<route>-<width>x<height>-<state>.png。
  snapshotPathTemplate: '{testDir}/baselines/{arg}{ext}',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: {
    timeout: 15_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.002,
      animations: 'disabled',
      caret: 'hide',
    },
  },
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI === undefined ? 'list' : 'github',
  use: {
    viewport: { width: 1366, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    trace: 'off',
  },
  projects: BLOCK_ONLY
    ? [
        {
          name: BLOCK_RUNTIME_ONLY ? 'block-runtime' : 'block-review',
          testMatch: BLOCK_RUNTIME_ONLY
            ? /block-(composed|runtime-batch)\.spec\.ts/
            : /block-pairing\.spec\.ts/,
          use: {
            ...devices['Desktop Chrome'],
            viewport: { width: 1366, height: 900 },
            deviceScaleFactor: 1,
          },
        },
      ]
    : defaultProjects,
  ...(BLOCK_ONLY ? {} : { webServer: siteWebServers }),
});
