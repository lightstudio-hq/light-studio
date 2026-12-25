#!/usr/bin/env node
/**
 * G-12 性能测量（`docs/specs/performance.md` §3.4）。
 *
 * 用法：`node scripts/measure-performance.mjs`，人工在本机跑，把输出记进
 * `docs/records/YYYY-MM-DD-perf-baseline.md`。**不进 `pnpm check`**。
 *
 * 为什么是「壳 + vitest 子进程」：仓库阶段 1 没有构建步骤，内核包是 TypeScript 源码，
 * 直接 `node` 起不来；vitest 才带 `@psb/source` 条件解析与 TS 转译。这个文件只负责
 * 起子进程、读结果 JSON、打印人读摘要，测量逻辑在 `tests/perf/measure.test.ts`。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const outDir = mkdtempSync(join(tmpdir(), 'psb-perf-'));
const resultPath = join(outDir, 'result.json');
const vitestBin = join(root, 'node_modules', 'vitest', 'vitest.mjs');

const run = spawnSync(
  process.execPath,
  [vitestBin, 'run', '--config', 'scripts/measure.vitest.config.mjs'],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PERF_RESULT: resultPath },
    shell: false,
  },
);

if (run.status !== 0) {
  console.error('性能测量失败：vitest 子进程非零退出。');
  process.exit(run.status ?? 1);
}

let data;
try {
  data = JSON.parse(readFileSync(resultPath, 'utf8'));
} catch {
  console.error(`性能测量失败：读不到结果文件 ${resultPath}`);
  process.exit(1);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

const lines = [];
lines.push('G-12 性能测量（docs/specs/performance.md §3）');
lines.push('');
lines.push(
  `机器：${data.machine.platform} ${data.machine.cpuModel} × ${String(data.machine.cpus)} 核 / ${String(
    Math.round(data.machine.memBytes / 1024 / 1024 / 1024),
  )}GB / Node ${data.machine.node}`,
);
lines.push(`样本：${data.sample}（${String(data.runs.length)} 次取中位数）`);
lines.push('');
lines.push('预算项：');
for (const [id, budget] of Object.entries(data.budgets)) {
  const status = budget.status === 'measured' ? budget.measured : 'not-measurable';
  lines.push(`  ${id}  ${budget.title}  上限 ${budget.limit}  实测 ${status}`);
  if (budget.verdict !== undefined) {
    lines.push(`        ▸ ${budget.verdict}`);
  }
  if (budget.reason !== undefined) {
    lines.push(`        —— ${budget.reason}`);
  }
}
lines.push('');
lines.push('信息项（无预算，只作归因用）：');
lines.push(`  check 中位数  ${String(data.info.checkMs)}ms`);
lines.push(`  build 中位数  ${String(data.info.buildMs)}ms`);
lines.push(`  build 内存峰值 ${String(data.info.buildRssPeakMb)}MB`);
if (Array.isArray(data.info.b01ImportSeconds)) {
  lines.push(
    `  B-01 导入三跑  ${data.info.b01ImportSeconds.join(' / ')}s（样本合计 ${String(data.info.b01PhotoBytesTotal)}B）`,
  );
}
if (Array.isArray(data.info.b01ImportRssPeakMb)) {
  lines.push(`  B-01 导入内存峰值三跑  ${data.info.b01ImportRssPeakMb.join(' / ')}MB`);
}
if (Array.isArray(data.info.b02Seconds)) {
  lines.push(`  B-02 单图派生三跑  ${data.info.b02Seconds.join(' / ')}s`);
}
if (Array.isArray(data.info.b04Ms)) {
  lines.push(`  B-04 预览首屏三跑  ${data.info.b04Ms.join(' / ')}ms`);
}
lines.push('');
lines.push(`JSON：${JSON.stringify(data)}`);
console.log(lines.join('\n'));
