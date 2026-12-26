/**
 * 公开站视觉基线的预设清单与夹具。
 *
 * 工具链按预设参数化的单一真相：`tests/configs/playwright.visual.config.ts` 从这里读清单生成
 * 「每预设一个 webServer + 一个 Playwright 项目」（端口/项目名唯一），spec 从这里
 * 拿扩展后的 `test`（自定义夹具 `sitePreset`）按项目读到自己那一套端口。
 *
 * ADR-0101（D-302）退役 9 套内置 v1 预设（原 `apps/site-runtime/templates/`）后，
 * `editorial-ivory`、`editorial-mono`、`editorial-cascade`、`editorial-archival`、
 * `cimaise-portfolio`、`editorial-colonnade`、`editorial-lattice` 7 套预设已从本清单移除，
 * 仅保留由 `tests/fixtures/legacy-test-templates/editorial-black` 提供的 `editorial-black`
 * 作为 v1 公开站视觉基线样本（主检出端口 4326，对应槽位 0）。
 *
 * 端口台账（ADR-0049 / D-188）：预设端口仍随所在检出的端口段取值，不再全局写死。
 * - 主检出（含 CI 克隆）：保留历史台账 4326-4333（4317 开发 / 4319·4320 e2e /
 *   4321·4322 Studio 视觉 / 4326 起为槽位基址）。
 * - 链接工作树：`tests/ports.ts` 按 `git worktree list` 名次派生段（4520 起 12 口
 *   一块），段内 `+4…+11` 共 8 个槽位仍与其他专项 Playwright 配置共用（如 local-photo、
 *   system-font、w16-s7-p6/p7/p8），因此 `tests/ports.ts` 保留 8 槽容量不变。
 */

import { test as base } from '@playwright/test';

import { TEST_PORTS } from '../ports.js';

/** 单个预设的运行面：id（= apps/site-runtime/templates 目录名）+ 静态服务端口。 */
export interface SitePresetConfig {
  readonly id: string;
  readonly port: number;
}

/** 公开站视觉覆盖的预设（ADR-0101 / D-302 后仅保留 editorial-black；端口取段内槽位序）。 */
export const SITE_PRESETS: readonly SitePresetConfig[] = [
  { id: 'editorial-black', port: TEST_PORTS.presetPort(0) },
];

if (SITE_PRESETS.length > TEST_PORTS.presetCapacity) {
  throw new Error(
    `公开站预设 ${String(SITE_PRESETS.length)} 套超出端口段容量 ${String(TEST_PORTS.presetCapacity)}` +
      `（${TEST_PORTS.segment}）；扩容先改 tests/ports.ts 的 SEGMENT_SIZE（ADR-0049 §2.3）。`,
  );
}

/** 项目自述夹具：`{ option: true }` 强制每个 site 项目显式声明自己测哪套预设。 */
export type SitePresetFixtures = { sitePreset: SitePresetConfig };

export const test = base.extend<SitePresetFixtures>({
  // 占位默认值：option 标记要求项目必须覆写；漏配时 id 为空串，
  // spec 侧的预设清单校验会给出明确报错，不会误截别家端口。
  sitePreset: [{ id: '', port: 0 }, { option: true }],
});

export const expect = base.expect;
