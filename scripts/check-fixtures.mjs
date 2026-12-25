#!/usr/bin/env node
/**
 * 三份样本项目的验收（`docs/dev/testing.md` §4.2）。
 *
 * 用法：`node scripts/check-fixtures.mjs`（`pnpm fixtures:verify` / `pnpm test:fixtures`）。
 *
 * 为什么不是自己实现一遍断言：验收逻辑是纯 TS，要 import 内核包源码，只能经由
 * vitest 的 `@psb/source` 解析（D-060）。这里只负责起子进程、原样转发退出码，
 * 断言全在 `tests/fixtures/verify-{minimal,typical,broken}.test.ts`。
 *
 * 阶段 1 的 `minimal` 由内核单测在临时目录里复制使用，没有独立 verify 文件；
 * 这里只跑确实存在的 verify 文件，并打印实际跑到哪些。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const candidates = [
  'tests/fixtures/verify-minimal.test.ts',
  'tests/fixtures/verify-typical.test.ts',
  'tests/fixtures/verify-broken.test.ts',
];
const files = candidates.filter((file) => existsSync(join(root, file)));

if (files.length === 0) {
  console.error('没有找到任何 tests/fixtures/verify-*.test.ts。');
  process.exit(1);
}

const vitestBin = join(root, 'node_modules', 'vitest', 'vitest.mjs');
console.log(`样本验收：${files.join('、')}`);
const run = spawnSync(process.execPath, [vitestBin, 'run', ...files], {
  cwd: root,
  stdio: 'inherit',
  shell: false,
});
process.exit(run.status ?? 1);
