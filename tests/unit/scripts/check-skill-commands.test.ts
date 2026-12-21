/**
 * check-skill-commands.mjs 的最小自检（skill-commands.md §9 / Wave 13 S3）：
 * 真规格 + 真实现 → 静态四组全绿；注入坏样本 → 对应组必须变红——门禁本身有效
 * （§11 冻结条件 3 的精神）。动态面（断言 4–7）由 tests/unit/skill-cli 套件承载，
 * 这里不重复跑 vitest（docs:check 的规则 10 会跑整套）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { checkStatic, selfTest } from '../../../scripts/check-skill-commands.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specText = readFileSync(join(REPO_ROOT, 'docs', 'specs', 'skill-commands.md'), 'utf8');
const argsText = readFileSync(join(REPO_ROOT, 'packages', 'skill-cli', 'src', 'args.ts'), 'utf8');
const envelopeText = readFileSync(
  join(REPO_ROOT, 'packages', 'skill-cli', 'src', 'envelope.ts'),
  'utf8',
);
const adrFile = readdirSync(join(REPO_ROOT, 'docs', 'adr')).find((name) =>
  name.startsWith('0037-'),
);
const adr0037Text = readFileSync(join(REPO_ROOT, 'docs', 'adr', adrFile ?? ''), 'utf8');
const mainText = readFileSync(join(REPO_ROOT, 'packages', 'skill-cli', 'src', 'main.ts'), 'utf8');
const implSources = [{ file: 'main.ts', text: mainText }];

function runStatic(overrides: Partial<Parameters<typeof checkStatic>[0]> = {}) {
  return checkStatic({
    specText,
    argsText,
    envelopeText,
    adr0037Text,
    implSources,
    ...overrides,
  });
}

describe('check-skill-commands（§9 断言脚本）', () => {
  it('真规格 + 真实现：静态四组零失败（动态面另有套件与 docs:check 规则 10 承载）', () => {
    expect(runStatic().failures).toEqual([]);
  });

  it('坏样本：实现删命令（含曾被排除的 deploy-check / mcp / proto）→ 断言 1 红', () => {
    for (const target of ["  'export',\n", "  'deploy-check',\n", "  'mcp',\n", "  'proto',\n"]) {
      const result = runStatic({ argsText: argsText.replace(target, '') });
      expect(
        result.failures.some((line: string) => line.startsWith('断言 1')),
        `删除 ${target.trim()} 必须触发断言 1`,
      ).toBe(true);
    }
  });

  it('坏样本：给 proto check 塞未豁免的 --title → 断言 7 红', () => {
    const result = runStatic({
      argsText: argsText.replace(
        "    { name: 'visual', kind: 'flag' },",
        "    { name: 'visual', kind: 'flag' },\n    { name: 'title', kind: 'value' },",
      ),
    });
    expect(result.failures.some((line: string) => line.startsWith('断言 7'))).toBe(true);
  });

  it('坏样本：退出码越界 → 断言 2 红', () => {
    const result = runStatic({ envelopeText: envelopeText.replace('  usage: 2,', '  usage: 7,') });
    expect(result.failures.some((line: string) => line.startsWith('断言 2'))).toBe(true);
  });

  it('坏样本：退出码与规格表不一致 → 断言 2 红', () => {
    const result = runStatic({ envelopeText: envelopeText.replace('  env: 4,', '  env: 5,') });
    expect(result.failures.some((line: string) => line.startsWith('断言 2'))).toBe(true);
  });

  it('坏样本：给内容命令塞自由文本参数 → 断言 7 红', () => {
    const result = runStatic({
      argsText: argsText.replace(
        "  'work delete': [{ name: 'id', kind: 'value' }],",
        "  'work delete': [{ name: 'id', kind: 'value' }, { name: 'title', kind: 'value' }],",
      ),
    });
    expect(result.failures.some((line: string) => line.startsWith('断言 7'))).toBe(true);
  });

  it('--self-test 入口：三组坏样本全部变红', () => {
    expect(selfTest({ specText, argsText, envelopeText, adr0037Text })).toEqual([]);
  });
});
