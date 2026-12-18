/**
 * 说明书门禁的负例自测（ADR-0036 §6.1 / §6.2）：证明 pnpm skills:check 真的会失败。
 *
 * 做法：把真仓 `.agents/skills/` 复制进临时样本 → 跑一次 `gen` 造出干净的生成物 →
 * 破坏一处 → 断言 `--check` 退出 1 并点名文件。跟着 pnpm test 跑，不靠人记得手动验。
 */
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'gen-skills.mjs');

interface RunResult {
  readonly code: number;
  readonly output: string;
}

/** 在样本根上跑 `gen-skills.mjs`（默认生成；带 extraArgs 可传 `--check`）。 */
function runSkillsGate(root: string, extraArgs: readonly string[] = []): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [scriptPath, '--root', root, ...extraArgs],
      { cwd: repoRoot, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${String(stdout)}\n${String(stderr)}`.trim();
        if (error && typeof error.code !== 'number') {
          reject(new Error(`说明书门禁没能跑起来：${String(error.message)}\n${output}`));
          return;
        }
        resolve({ code: error ? Number(error.code) : 0, output });
      },
    );
  });
}

describe('pnpm skills:check 的负例自测', () => {
  let base: string;

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'psb-skills-gate-'));
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  /** 复制真仓 19 份原稿到样本并跑一次 gen，得到「刚生成完」的干净基准。 */
  async function fixture(name: string): Promise<string> {
    const dir = path.join(base, name);
    await cp(path.join(repoRoot, '.agents', 'skills'), path.join(dir, '.agents', 'skills'), {
      recursive: true,
    });
    const gen = await runSkillsGate(dir);
    if (gen.code !== 0) {
      throw new Error(`样本 gen 失败，负例失去基准：\n${gen.output}`);
    }
    return dir;
  }

  it('刚生成完的样本 --check 通过（正例对照）', async () => {
    const dir = await fixture('clean');
    const result = await runSkillsGate(dir, ['--check']);
    expect(result.code).toBe(0);
    expect(result.output).toContain('19');
  });

  it('改一份 SKILL.md 不重新生成：退出 1 并点名该文件（ADR-0036 §6.1）', async () => {
    const dir = await fixture('edited');
    const target = path.join(dir, '.agents', 'skills', 'psb-site', 'SKILL.md');
    await writeFile(target, `${await readFile(target, 'utf8')}\n被改过的一行\n`);
    const result = await runSkillsGate(dir, ['--check']);
    expect(result.code).toBe(1);
    expect(result.output).toContain('psb-site/SKILL.md');
  });

  it('删一份 SKILL.md 不重新生成：退出 1（ADR-0036 §6.2）', async () => {
    const dir = await fixture('deleted');
    await rm(path.join(dir, '.agents', 'skills', 'psb-copy', 'SKILL.md'));
    const result = await runSkillsGate(dir, ['--check']);
    expect(result.code).toBe(1);
    expect(result.output).toContain('psb-copy');
  });

  it('手改生成物 skills.generated.ts：退出 1', async () => {
    const dir = await fixture('tampered');
    const target = path.join(dir, 'packages', 'skill-cli', 'src', 'skills.generated.ts');
    await writeFile(
      target,
      (await readFile(target, 'utf8')).replace('"psb-audit/SKILL.md"', '"psb-audit-x/SKILL.md"'),
    );
    const result = await runSkillsGate(dir, ['--check']);
    expect(result.code).toBe(1);
    expect(result.output).toContain('skills.generated.ts');
  });
});
