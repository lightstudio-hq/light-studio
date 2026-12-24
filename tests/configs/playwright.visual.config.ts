/**
 * Playwright 的视觉回归配置（ADR-0047 / D-186；docs/dev/testing.md §4.7）。
 *
 * 与 e2e 分开：只跑 `tests/visual`，固定视口像素比对，不进 `pnpm check`。
 * - 夹具 `tests/fixtures/typical` → `tests/.tmp/visual-studio`，写在第一个
 *   webServer 的命令链里：配置模块会被 worker 再次求值，放顶层会删掉正在
 *   运行的服务刚写下的 `.studio/session.json`（e2e 踩过的坑）。
 * - 端口段（ADR-0049 / D-188）：主检出保持 4321 / 4322 不变；链接工作树由
 *   `tests/ports.ts` 按确定性规则派生进保留段 4520-4559（e2e +0/+1、视觉 +2/+3、
 *   预设台账 +4…+11），避开开发 4317 与本机 43xx 已知占用，根治跨工作树门禁
 *   端口互撞；`reuseExistingServer: false` 口径不变——端口被占时直接失败，
 *   不误连别的项目。
 * - B2 S0 起公开站基线：`tests/fixtures/typical` → `tests/.tmp/visual-site-<preset>`，
 *   经 `runBuild` 产出 `dist/<locale>/` 后由 `tests/visual/serve-site.mjs` 静态伺服。
 *   B2 T1 起按预设参数化（tests/visual/site-presets.ts 的 SITE_PRESETS 单一真相）：
 *   每预设一组「prepare（--preset <id>）+ serve + Playwright 项目」；ADR-0101（D-302）后
 *   SITE_PRESETS 仅保留 editorial-black（主检出端口 4326），链接工作树仍沿用 `tests/ports.ts`
 *   派生段 `+4…+11` 槽位（其余专项配置共用），台账口径见 site-presets.ts 头注。
 *   公开站无登录态，不需要令牌注入；对应 spec 只在 `site*` 项目里跑。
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
const TEST_PORTS = BLOCK_ONLY
  ? {
      visualApi: 0,
      visualUi: 0,
      presetCapacity: 0,
      presetPort: () => 0,
    }
  : (await import('../ports.js')).TEST_PORTS;
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'visual-studio');
const API_PORT = TEST_PORTS.visualApi;
const UI_PORT = TEST_PORTS.visualUi;
const UI_ORIGIN = `http://127.0.0.1:${String(UI_PORT)}`;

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

const defaultProjects = [
  {
    name: 'chromium',
    testIgnore: /(?:public-site|block-editor)\.spec\.ts/,
    use: {
      ...devices['Desktop Chrome'],
      viewport: { width: 1366, height: 900 },
      deviceScaleFactor: 1,
    },
  },
  ...SITE_PRESETS.map((preset) => ({
    name: siteProjectName(preset.id),
    testMatch: /public-site\.spec\.ts/,
    use: {
      ...devices['Desktop Chrome'],
      viewport: { width: 1366, height: 900 },
      deviceScaleFactor: 1,
      sitePreset: { id: preset.id, port: preset.port },
    },
  })),
];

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
    baseURL: UI_ORIGIN,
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
  ...(BLOCK_ONLY
    ? {}
    : {
        webServer: [
          {
            command: `node tests/visual/prepare-project.mjs && node apps/studio/scripts/serve.mjs --project "${PROJECT_DIR}" --port ${String(API_PORT)}`,
            cwd: REPO_ROOT,
            // health 需要令牌，裸请求是 401；Playwright 把 400–403 也当「服务已就绪」。
            url: `http://127.0.0.1:${String(API_PORT)}/api/health`,
            reuseExistingServer: false,
            timeout: 240_000,
            stdout: 'ignore',
            stderr: 'pipe',
          },
          {
            command: `pnpm --filter @psb/studio dev --port ${String(UI_PORT)}`,
            cwd: REPO_ROOT,
            url: UI_ORIGIN,
            env: {
              PSB_STUDIO_PROJECT: PROJECT_DIR,
              PSB_STUDIO_PORT: String(API_PORT),
            },
            reuseExistingServer: false,
            timeout: 240_000,
          },
          ...siteWebServers,
        ],
      }),
});
