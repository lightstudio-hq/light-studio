/**
 * 文档门禁的负例自测（B10）：证明 pnpm docs:check 真的会失败。
 *
 * 做法：在临时目录里造一个最小仓形样本，逐条把规则踩红，断言退出码与报错文案。
 * 跟着每次 pnpm test / CI 跑，不靠人记得手动验。
 */
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'check-agent-docs.mjs');

const BASE_FILES: Record<string, string> = {
  'AGENTS.md': [
    '# AGENTS.md',
    '',
    '入口文档：docs/README.md',
    '',
    '唯一必跑命令：pnpm check',
    '',
    '运行时：Node 24.11.1',
    '',
  ].join('\n'),
  'docs/ROADMAP.md': [
    '---',
    'title: 路线图',
    'summary: 这个项目现在在哪、下一步做什么',
    'status: living',
    '---',
    '',
    '# ROADMAP',
    '',
    '回到 [README](README.md)。',
    '',
  ].join('\n'),
  'package.json': `${JSON.stringify(
    {
      name: 'docs-gate-fixture',
      private: true,
      type: 'module',
      engines: { node: '>=24.11.0 <25' },
      packageManager: 'pnpm@12.14.0',
      scripts: { check: 'node -e ""' },
    },
    null,
    2,
  )}\n`,
  '.node-version': '24.11.1\n',
};

async function writeFixture(root: string, files: Record<string, string>): Promise<void> {
  const merged = { ...BASE_FILES, ...files };
  for (const [relative, content] of Object.entries(merged)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

interface RunResult {
  code: number;
  output: string;
}

function runDocsGate(root: string, extraArgs: string[] = []): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [scriptPath, '--root', root, ...extraArgs],
      { cwd: repoRoot, windowsHide: true },
      (error, stdout, stderr) => {
        const output = `${String(stdout)}\n${String(stderr)}`.trim();
        if (error && typeof error.code !== 'number') {
          reject(new Error(`文档门禁没能跑起来：${String(error.message)}\n${output}`));
          return;
        }
        resolve({ code: error ? Number(error.code) : 0, output });
      },
    );
  });
}

/**
 * 按 frontmatter 生成 docs/README.md。--write-index 会顺带跑检查，所以这里只把用法错误
 * （退出码 2）当失败——负例样本本来就可能在别处踩红，退出码 1 是预期内的。
 */
async function writeIndex(root: string): Promise<void> {
  const result = await runDocsGate(root, ['--write-index']);
  if (result.code === 2) {
    throw new Error(`生成 docs/README.md 时用法错误：\n${result.output}`);
  }
}

describe('pnpm docs:check 的负例自测', () => {
  let base: string;
  const dirs: string[] = [];

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'psb-docs-gate-'));
  });

  afterAll(async () => {
    for (const dir of dirs.reverse()) {
      await rm(dir, { recursive: true, force: true });
    }
    await rm(base, { recursive: true, force: true });
  });

  /**
   * 造一个样本，并按 frontmatter 生成 docs/README.md（规则 4 的基准），
   * 这样后面的负例只需要破坏一处，不会因为索引缺失而顺带踩红别的规则。
   */
  async function fixture(files: Record<string, string> = {}): Promise<string> {
    const dir = await mkdtemp(path.join(base, 'fixture-'));
    dirs.push(dir);
    await writeFixture(dir, files);
    await writeIndex(dir);
    return dir;
  }

  it('干净样本必须通过（否则下面的失败可能是脚本坏了，而不是规则生效）', async () => {
    const result = await runDocsGate(await fixture());
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('规则 1');
    expect(result.output).toContain('规则 3');
    expect(result.output).toContain('规则 4');
    expect(result.output).toContain('规则 6');
    expect(result.output).toContain('规则 8');
    expect(result.output).toContain('规则 9');
  });

  it('断链时规则 1 必须失败，并且首条错误是一句能读懂的话', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/broken.md': '# 断链\n\n[缺的](不存在.md)\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(
      /✗ 规则 1｜docs\/broken\.md 里的链接 不存在\.md 指向不存在的 [^\n]+。/u,
    );
  });

  it('AGENTS.md 提到不存在的路径时规则 2 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'AGENTS.md': '# AGENTS.md\n\n规范在 docs/MISSING.md。\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('规则 2');
    expect(result.output).toContain('docs/MISSING.md');
  });

  it('frontmatter sources 里有不存在的仓内路径时规则 3 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/specs/sources.md': [
          '---',
          'title: 来源负例',
          'summary: 有一条 source 不存在',
          'status: living',
          'sources:',
          '  - docs/ROADMAP.md',
          '  - docs/GONE.md',
          '---',
          '',
          '# 来源负例',
          '',
        ].join('\n'),
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(
      /✗ 规则 3｜docs\/specs\/sources\.md 的 frontmatter sources 里写了 docs\/GONE\.md，但仓库里没有这个文件。/u,
    );
  });

  it('sources 都真实存在、仓外只读资料跳过时规则 3 必须通过', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/specs/sources.md': [
          '---',
          'title: 来源正例',
          'summary: 仓内路径存在，仓外绝对路径跳过',
          'status: living',
          'sources:',
          '  - docs/ROADMAP.md',
          '  - E:\\project\\code\\lnsylight-planning\\docs\\product\\PRD.md',
          '---',
          '',
          '# 来源正例',
          '',
        ].join('\n'),
      }),
    );
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain('规则 3');
  });

  it('docs/README.md 被手改后规则 4 必须失败', async () => {
    const dir = await fixture();
    const indexFile = path.join(dir, 'docs', 'README.md');
    const original = await readFile(indexFile, 'utf8');
    const tampered = original.replace('- [路线图](ROADMAP.md)', '- [路线图（手改）](ROADMAP.md)');
    expect(tampered, '样本里没有找到可篡改的索引行').not.toBe(original);
    await writeFile(indexFile, tampered);
    const result = await runDocsGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(
      /✗ 规则 4｜docs\/README\.md 与 frontmatter 生成结果不一致：第 \d+ 行应为「[^」]*」，实际是「[^」]*」。/u,
    );
    expect(result.output).toContain('--write-index');
  });

  it('缺 docs/README.md 时规则 4 必须失败', async () => {
    const dir = await fixture();
    await rm(path.join(dir, 'docs', 'README.md'));
    const result = await runDocsGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(
      /✗ 规则 4｜docs\/README\.md 不存在；它是 \d+ 篇文档的唯一导航入口/u,
    );
  });

  it('ADR 编号跳号时规则 6 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/adr/0001-first.md': '# 第一篇\n',
        'docs/adr/0003-third.md': '# 第三篇\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/✗ 规则 6｜docs\/adr\/ 的 ADR 编号不连续：缺 0002/u);
  });

  it('ADR 编号重复时规则 6 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/adr/0001-first.md': '# 第一篇\n',
        'docs/adr/0001-second.md': '# 撞号的第二篇\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/✗ 规则 6｜docs\/adr\/ 里的 [^｜]*编号重复（都是 0001）。/u);
  });

  it('规格编号跳号时规则 6 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/specs/README.md': [
          '# 规格索引',
          '',
          '| 编号 | 文件 | 内容 |',
          '| --- | --- | --- |',
          '| G-01 | [甲](g-01.md) | 甲 |',
          '| G-03 | [丙](g-03.md) | 丙 |',
          '',
        ].join('\n'),
        'docs/specs/g-01.md': '# 甲\n',
        'docs/specs/g-03.md': '# 丙\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/✗ 规则 6｜docs\/specs\/README\.md 的规格编号不连续：缺 G-02/u);
  });

  it('规格编号重复时规则 6 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/specs/README.md': [
          '# 规格索引',
          '',
          '| 编号 | 文件 | 内容 |',
          '| --- | --- | --- |',
          '| G-01 | [甲](g-01.md) | 甲 |',
          '| G-01 | [乙](g-02.md) | 乙 |',
          '',
        ].join('\n'),
        'docs/specs/g-01.md': '# 甲\n',
        'docs/specs/g-02.md': '# 乙\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(
      /✗ 规则 6｜docs\/specs\/README\.md 里的规格编号 G-01 出现了 2 次。/u,
    );
  });

  it('docs/ 下出现白名单外的子目录时规则 5 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'docs/notes/extra.md': '# 白名单外\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('规则 5');
    expect(result.output).toContain('docs/notes/');
  });

  it('AGENTS.md 写了不存在的 pnpm 脚本时规则 8 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'AGENTS.md': '# AGENTS.md\n\n跑 pnpm ghost 就行。\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('规则 8');
    expect(result.output).toContain('ghost');
  });

  it('AGENTS.md 的 Node 版本与 .node-version 不一致时规则 8 必须失败', async () => {
    const result = await runDocsGate(
      await fixture({
        'AGENTS.md': '# AGENTS.md\n\n运行时：Node 24.11.1\n',
        '.node-version': '24.10.0\n',
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('规则 8');
    expect(result.output).toContain('24.10.0');
  });

  it('check 链里出现 test:trigger 时规则 9 必须失败（触发测试不进 check）', async () => {
    const result = await runDocsGate(
      await fixture({
        'package.json': `${JSON.stringify(
          {
            name: 'docs-gate-fixture',
            private: true,
            type: 'module',
            engines: { node: '>=24.11.0 <25' },
            packageManager: 'pnpm@12.14.0',
            scripts: { check: 'pnpm typecheck && pnpm test:trigger' },
          },
          null,
          2,
        )}
`,
      }),
    );
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('规则 9');
    expect(result.output).toContain('test:trigger');
  });

  it('--root 指向不存在的目录时按用法错误退出', async () => {
    const result = await runDocsGate(path.join(base, 'not-there'));
    expect(result.code, result.output).toBe(2);
  });

  it('缺失的 .gitignore 本地历史目录 review-assets/ 在规则 1 与规则 3 中放行，普通断链依然报错', async () => {
    const allowed = await runDocsGate(
      await fixture({
        'docs/dev/w16-history.md': [
          '---',
          'title: 历史归档引用正例',
          'summary: 引用未进仓的 review-assets/ 在干净克隆下允许跳过',
          'status: living',
          'sources:',
          '  - docs/ROADMAP.md',
          '  - apps/site-runtime/review-assets/foo/REPORT.md',
          '---',
          '',
          '# 历史归档',
          '',
          '见 [报告](../../apps/site-runtime/review-assets/foo/REPORT.md)。',
          '',
        ].join('\n'),
      }),
    );
    expect(allowed.code, allowed.output).toBe(0);

    const rejected = await runDocsGate(
      await fixture({
        'docs/dev/non-review-missing.md': [
          '---',
          'title: 普通断链负例',
          'summary: review-assets 之外的路径缺失依然必须报错',
          'status: living',
          'sources:',
          '  - apps/site-runtime/style-families/missing/REPORT.md',
          '---',
          '',
          '# 普通断链',
          '',
          '见 [缺失](../../apps/site-runtime/style-families/missing/REPORT.md)。',
          '',
        ].join('\n'),
      }),
    );
    expect(rejected.code, rejected.output).toBe(1);
    expect(rejected.output).toContain('规则 1');
    expect(rejected.output).toContain('规则 3');
  });

  it('悬空符号链接/junction 必须被规则 7 的 lstat 拦截', async () => {
    const dir = await fixture({});
    const targetDir = path.join(dir, 'temp-target');
    const linkDir = path.join(dir, 'dangling-link');
    await mkdir(targetDir, { recursive: true });
    await symlink(targetDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    await rm(targetDir, { recursive: true, force: true });

    const result = await runDocsGate(dir);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('dangling-link');
    expect(result.output).toContain('符号链接');
  });
});
