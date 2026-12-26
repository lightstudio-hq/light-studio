/**
 * 命令文档对账门禁（pnpm commands:check）的负例自测。
 *
 * 证明 scripts/check-commands-docs.mjs 真的会失败：在临时目录里摆一份**形状与真件
 * 一致**的最小 args.ts（命令表来源）与两张卡，逐类踩红——未知命令名、未知参数名、
 * 串台的参数名（选项存在但不属于该命令）、未知卡名、缺失的脚本路径——断言退出码与
 * 能定位到文件行的报错。干净样本必须通过，否则下面的失败可能是脚本坏了而不是规则生效。
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'check-commands-docs.mjs');

/** 形状与真 args.ts 一致的迷你命令表：抽取器按真实声明形状解析。 */
const ARGS_TS = [
  "export type CommandName = 'init' | 'check' | 'session' | 'content' | 'link' | 'export' | 'proto';",
  "export type SessionAction = 'begin' | 'status';",
  "export type ContentAction = 'list' | 'work';",
  "export type ContentEntityAction = 'create' | 'delete';",
  "export type ProtoAction = 'init' | 'check';",
  'export interface OptionSpec {',
  '  readonly name: string;',
  "  readonly kind: 'value' | 'flag';",
  '}',
  'export const GLOBAL_OPTIONS: readonly OptionSpec[] = [',
  "  { name: 'root', kind: 'value' },",
  "  { name: 'help', kind: 'flag' },",
  '];',
  'export const COMMAND_OPTIONS: Readonly<Record<CommandName, readonly OptionSpec[]>> = {',
  "  init: [{ name: 'name', kind: 'value' }],",
  "  check: [{ name: 'level', kind: 'value' }],",
  "  link: [{ name: 'work', kind: 'value' }],",
  "  export: [{ name: 'out', kind: 'value' }],",
  '};',
  'export const CONTENT_OPTIONS: Readonly<Record<string, readonly OptionSpec[]>> = {',
  "  list: [{ name: 'type', kind: 'value' }],",
  "  'work create': [{ name: 'assets', kind: 'value' }],",
  '};',
  'export const SESSION_OPTIONS: Readonly<Record<SessionAction, readonly OptionSpec[]>> = {',
  "  begin: [{ name: 'task', kind: 'value' }],",
  '  status: [],',
  '};',
  'export const PROTO_OPTIONS: Readonly<Record<ProtoAction, readonly OptionSpec[]>> = {',
  "  init: [{ name: 'id', kind: 'value' }],",
  "  check: [{ name: 'id', kind: 'value' }],",
  '};',
  "export const LINK_ACTIONS = ['set'] as const;",
  '',
].join('\n');

const SITE_SKILL = [
  '---',
  'name: psb-site',
  'description: 总规矩',
  'version: 1',
  '---',
  '# 总规矩',
  '',
  '- 开工：`psb session begin --task 示例`。',
  '- 盘点：`psb content list --type work`。',
  '- 建骨架：`psb content work create`。',
  '- 帮助：`psb --help`。',
  '- 修报错看 psb-fix。',
  '',
].join('\n');

const FIX_SKILL = [
  '---',
  'name: psb-fix',
  'description: 修报错',
  'version: 1',
  '---',
  '# 修报错',
  '',
  '- 跑 `psb check --level save`。',
  '- 修完交回 psb-site。',
  '',
].join('\n');

interface RunResult {
  code: number;
  output: string;
}

function runGate(root: string): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [scriptPath, '--root', root],
      { cwd: repoRoot, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${String(stdout)}\n${String(stderr)}`.trim();
        if (error && typeof error.code !== 'number') {
          reject(new Error(`对账脚本没能跑起来：${String(error.message)}\n${output}`));
          return;
        }
        resolve({ code: error ? Number(error.code) : 0, output });
      },
    );
  });
}

async function writeFixture(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

describe('pnpm commands:check 的负例自测', () => {
  let base: string;
  const dirs: string[] = [];

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'psb-commands-gate-'));
  });

  afterAll(async () => {
    for (const dir of dirs.reverse()) {
      await rm(dir, { recursive: true, force: true });
    }
    await rm(base, { recursive: true, force: true });
  });

  async function fixture(files: Record<string, string> = {}): Promise<string> {
    const dir = await mkdtemp(path.join(base, 'fixture-'));
    dirs.push(dir);
    await writeFixture(dir, {
      'packages/skill-cli/src/args.ts': ARGS_TS,
      '.agents/skills/psb-site/SKILL.md': SITE_SKILL,
      '.agents/skills/psb-fix/SKILL.md': FIX_SKILL,
      ...files,
    });
    return dir;
  }

  it('干净样本必须通过（否则下面的失败可能是脚本坏了，而不是规则生效）', async () => {
    const result = await runGate(await fixture());
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('命令名/参数名/卡名/脚本路径');
  });

  it('未知命令名必须失败，并定位到文件与行', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 先跑 \`psb frobnicate\`。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('命令名');
    expect(result.output).toContain('frobnicate');
    expect(result.output).toMatch(/psb-fix\/SKILL\.md:\d+/u);
  });

  it('未知参数名必须失败', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 跑 \`psb check --ghost\`。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('参数名');
    expect(result.output).toContain('--ghost');
  });

  it('选项存在但不属于该命令（串台）必须失败', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 跑 \`psb check --out x.zip\`。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('参数名');
    expect(result.output).toContain('check 不收这个选项');
  });

  it('提到的卡不存在必须失败', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 再往下是 psb-ghost 的活。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('psb-ghost');
    expect(result.output).toContain('不存在');
  });

  it('提到的脚本路径不存在必须失败', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 跑 \`node scripts/ghost.mjs\` 自查。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('scripts/ghost.mjs');
    expect(result.output).toContain('脚本路径');
  });

  it('--root 指向不存在的目录时按用法错误退出', async () => {
    const result = await runGate(path.join(base, 'not-there'));
    expect(result.code, result.output).toBe(2);
  });

  it('content work 未知动作与错误选项必须失败（不再被死分支放行）', async () => {
    const dir = await fixture({
      '.agents/skills/psb-fix/SKILL.md': `${FIX_SKILL}- 跑 \`psb content work create --ghost\`。\n`,
    });
    const result = await runGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('--ghost');
  });

  it('SKILL.en.md 纳入检查且不误报 CSS 变量与 .psb-digest', async () => {
    const okDir = await fixture({
      '.agents/skills/psb-fix/SKILL.en.md':
        '---\nname: psb-fix\ndescription: Fix\n---\n\nUse `--psb-bg` and `.psb-digest`, then run `psb check`.\n',
    });
    const okResult = await runGate(okDir);
    expect(okResult.code, okResult.output).toBe(0);

    const badDir = await fixture({
      '.agents/skills/psb-fix/SKILL.en.md':
        '---\nname: psb-fix\ndescription: Fix\n---\n\nRun `psb frobnicate`.\n',
    });
    const badResult = await runGate(badDir);
    expect(badResult.code, badResult.output).toBe(1);
    expect(badResult.output).toContain('SKILL.en.md');
  });
});
