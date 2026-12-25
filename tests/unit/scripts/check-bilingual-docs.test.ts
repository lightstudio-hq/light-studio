/**
 * 双语核心文档配对核对脚本（scripts/check-bilingual-docs.mjs）的契约与负例自测。
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'check-bilingual-docs.mjs');
const genSkillsScriptPath = path.join(repoRoot, 'scripts', 'gen-skills.mjs');
const commandsDocsScriptPath = path.join(repoRoot, 'scripts', 'check-commands-docs.mjs');

const EXPECTED_19_SKILLS = [
  'psb-audit',
  'psb-compose',
  'psb-copy',
  'psb-curate',
  'psb-custom-block',
  'psb-deploy',
  'psb-detail',
  'psb-fix',
  'psb-frame',
  'psb-home',
  'psb-mobile',
  'psb-new',
  'psb-organize',
  'psb-plan',
  'psb-protect',
  'psb-prototype',
  'psb-publish',
  'psb-site',
  'psb-skin',
] as const;

const BODY_SAMPLE =
  '# Sample Document\n\nThis is a sufficiently long markdown body exceeding fifty characters for bilingual doc validation.\n';
const SKILL_SAMPLE = `---\nname: sample\nversion: 4\n---\n\n${BODY_SAMPLE}`;

interface RunResult {
  readonly code: number;
  readonly output: string;
}

function runNodeScript(script: string, args: readonly string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [script, ...args],
      { cwd: repoRoot, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${String(stdout)}\n${String(stderr)}`.trim();
        if (error && typeof error.code !== 'number') {
          reject(new Error(`脚本执行失败：${String(error.message)}\n${output}`));
          return;
        }
        resolve({ code: error ? Number(error.code) : 0, output });
      },
    );
  });
}

function runBilingualCheck(args: readonly string[]): Promise<RunResult> {
  return runNodeScript(scriptPath, args);
}

async function createCleanFixture(base: string): Promise<string> {
  const dir = await mkdtemp(path.join(base, 'fixture-'));
  const files: Record<string, string> = {
    'README.md': BODY_SAMPLE,
    'README.zh-CN.md': BODY_SAMPLE,
    'CONTRIBUTING.md': BODY_SAMPLE,
    'CONTRIBUTING.zh-CN.md': BODY_SAMPLE,
    'docs/specs/README.md': BODY_SAMPLE,
    'docs/specs/README.en.md': BODY_SAMPLE,
    'docs/specs/data-model.md': BODY_SAMPLE,
    'docs/specs/data-model.en.md': BODY_SAMPLE,
  };
  for (const skill of EXPECTED_19_SKILLS) {
    files[`.agents/skills/${skill}/SKILL.md`] = SKILL_SAMPLE;
    files[`.agents/skills/${skill}/SKILL.en.md`] = SKILL_SAMPLE;
  }
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
  return dir;
}

describe('scripts/check-bilingual-docs.mjs', () => {
  let base: string;
  const dirs: string[] = [];

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'psb-bilingual-check-'));
  });

  afterAll(async () => {
    for (const dir of dirs.reverse()) {
      await rm(dir, { recursive: true, force: true });
    }
    await rm(base, { recursive: true, force: true });
  });

  async function makeFixture(): Promise<string> {
    const dir = await createCleanFixture(base);
    dirs.push(dir);
    return dir;
  }

  it('在真实仓库根目录运行必须通过并汇报完整配对数量', async () => {
    const result = await runBilingualCheck(['--root', repoRoot]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('根目录 2 对');
    expect(result.output).toContain('建站指南 19 对');
    expect(result.output).toContain('核心规格 9 对');

    for (const skill of EXPECTED_19_SKILLS) {
      const zhPath = path.join(repoRoot, '.agents', 'skills', skill, 'SKILL.md');
      const enPath = path.join(repoRoot, '.agents', 'skills', skill, 'SKILL.en.md');
      expect(existsSync(zhPath), `缺少 ${skill}/SKILL.md`).toBe(true);
      expect(existsSync(enPath), `缺少 ${skill}/SKILL.en.md`).toBe(true);
      expect(await readFile(zhPath, 'utf8')).toMatch(/^version:\s*4\b/mu);
      expect(await readFile(enPath, 'utf8')).toMatch(/^version:\s*4\b/mu);
    }
  });

  it('19 套双语技能卡同时通过 gen-skills.mjs --check 与 check-commands-docs.mjs 门禁', async () => {
    const skillsCheck = await runNodeScript(genSkillsScriptPath, ['--check', '--root', repoRoot]);
    expect(skillsCheck.code, skillsCheck.output).toBe(0);
    expect(skillsCheck.output).toContain('19 份说明书与摘要、生成物一致');

    const commandsCheck = await runNodeScript(commandsDocsScriptPath, ['--root', repoRoot]);
    expect(commandsCheck.code, commandsCheck.output).toBe(0);
    expect(commandsCheck.output).toContain('38 份说明书');
  });

  it('干净的临时样本目录必须通过', async () => {
    const dir = await makeFixture();
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('全部成对完整');
  });

  it('缺少 README.zh-CN.md 时必须失败并点名缺失文件', async () => {
    const dir = await makeFixture();
    await rm(path.join(dir, 'README.zh-CN.md'));
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('README.zh-CN.md');
  });

  it('缺少 SKILL.en.md 时必须失败并点名缺失文件', async () => {
    const dir = await makeFixture();
    await rm(path.join(dir, '.agents', 'skills', 'psb-site', 'SKILL.en.md'));
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('.agents/skills/psb-site/SKILL.en.md');
  });

  it('缺少 specs/*.en.md 时必须失败并点名缺失文件', async () => {
    const dir = await makeFixture();
    await rm(path.join(dir, 'docs', 'specs', 'data-model.en.md'));
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('docs/specs/data-model.en.md');
  });

  it('存在孤儿 .en.md（缺少中文原稿）时必须失败并点名孤儿文件', async () => {
    const dir = await makeFixture();
    await writeFile(path.join(dir, 'docs', 'specs', 'orphan.en.md'), BODY_SAMPLE, 'utf8');
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('docs/specs/orphan.en.md');
    expect(result.output).toContain('docs/specs/orphan.md');
  });

  it('文档正文过短（<= 50 字符）时必须失败并点名文件', async () => {
    const dir = await makeFixture();
    await writeFile(
      path.join(dir, 'docs', 'specs', 'data-model.en.md'),
      '---\ntitle: Short\n---\nToo short.\n',
      'utf8',
    );
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('docs/specs/data-model.en.md');
  });

  it('整套 psb-deploy 缺失时，即使剩余 18 对均完整也必须失败', async () => {
    const dir = await makeFixture();
    await rm(path.join(dir, '.agents', 'skills', 'psb-deploy'), {
      recursive: true,
      force: true,
    });
    const result = await runBilingualCheck(['--root', dir]);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('至少 19 对');
  });

  it('--root 指向不存在目录或未知参数时返回退出码 2', async () => {
    const missing = await runBilingualCheck(['--root', path.join(base, 'non-existent')]);
    expect(missing.code, missing.output).toBe(2);

    const badArg = await runBilingualCheck(['--unknown-flag']);
    expect(badArg.code, badArg.output).toBe(2);
  });

  it('19 对技能卡样本中若 psb-deploy 或 psb-prototype 缺英译或正文过短必须失败', async () => {
    const dir = await makeFixture();
    const clean = await runBilingualCheck(['--root', dir]);
    expect(clean.code, clean.output).toBe(0);
    expect(clean.output).toContain('建站指南 19 对');

    await rm(path.join(dir, '.agents', 'skills', 'psb-deploy', 'SKILL.en.md'));
    const missingDeploy = await runBilingualCheck(['--root', dir]);
    expect(missingDeploy.code, missingDeploy.output).toBe(1);
    expect(missingDeploy.output).toContain('.agents/skills/psb-deploy/SKILL.en.md');

    await writeFile(
      path.join(dir, '.agents', 'skills', 'psb-deploy', 'SKILL.en.md'),
      SKILL_SAMPLE,
      'utf8',
    );
    await writeFile(
      path.join(dir, '.agents', 'skills', 'psb-prototype', 'SKILL.en.md'),
      '---\nname: psb-prototype\nversion: 4\n---\nToo short.\n',
      'utf8',
    );
    const shortProto = await runBilingualCheck(['--root', dir]);
    expect(shortProto.code, shortProto.output).toBe(1);
    expect(shortProto.output).toContain('.agents/skills/psb-prototype/SKILL.en.md');

    await writeFile(
      path.join(dir, '.agents', 'skills', 'psb-prototype', 'SKILL.en.md'),
      `---\nname: psb-prototype\nversion: 3\n---\n\n${BODY_SAMPLE}`,
      'utf8',
    );
    const mismatchVersion = await runBilingualCheck(['--root', dir]);
    expect(mismatchVersion.code, mismatchVersion.output).toBe(1);
    expect(mismatchVersion.output).toContain('双语版本不一致');
  });
});
