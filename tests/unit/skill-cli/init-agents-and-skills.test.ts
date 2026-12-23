/**
 * `psb init` 出厂根目录 `AGENTS.md` 与 19 套双语建站技能卡 v4 契约（ADR-0114）。
 *
 * 从 `main()` 真实入口验证：
 * 1. 初始化写出根目录 `AGENTS.md`，仅含相对 cwd 命令，无本机硬编码路径，声明 `assets/originals/` 只读与零 GPS/零密钥；
 * 2. 幂等重跑不覆写用户或 AI 已修改的 `AGENTS.md` 与 `.agents/skills/`；
 * 3. 出厂包完整包含 19 套技能卡（含新增 `psb-deploy` 与 `psb-prototype`）及 `_shared/version.json`。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { runGit } from '../../../packages/git-service/src/index.js';
import { main } from '../../../packages/skill-cli/src/main.js';
import {
  SHARED_VERSION_JSON,
  SKILL_FILES,
} from '../../../packages/skill-cli/src/skills.generated.js';
import {
  freshDir,
  makeDeps,
  removeDir,
  setupApprovedFamily,
  type TestStyleFamily,
} from './helpers.js';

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

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeDir(dir);
  }
});

interface InitEnvelope {
  readonly ok: boolean;
  readonly value?: {
    readonly created?: readonly string[];
    readonly noop?: boolean;
  };
}

describe('psb init 写入根目录 AGENTS.md 与 19 套技能卡 v4（ADR-0114）', () => {
  let family: TestStyleFamily;
  beforeAll(async () => {
    family = await setupApprovedFamily();
  });
  afterAll(async () => {
    await family.cleanup();
  });

  it('写入根目录 AGENTS.md（相对命令、无硬编码路径、assets/originals/ 只读红线）并落盘全部 19 份技能卡', async () => {
    const dir = await freshDir('init-agents-19');
    dirs.push(dir);

    const { deps, out } = makeDeps(dir, { productionStyleFamilyRoots: [family.root] });
    const code = await main(['init', '--root', dir, '--no-commit'], deps);
    expect(code).toBe(0);

    const envelope = JSON.parse(out.join('')) as InitEnvelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.value?.noop).toBe(false);
    const created = envelope.value?.created ?? [];
    expect(created).toContain('AGENTS.md');
    expect(created).toContain('.agents/_shared/version.json');
    expect(created).toContain('.agents/skills/psb-deploy/SKILL.md');
    expect(created).toContain('.agents/skills/psb-prototype/SKILL.md');

    const agentsPath = join(dir, 'AGENTS.md');
    expect(existsSync(agentsPath)).toBe(true);
    const agentsText = await readFile(agentsPath, 'utf8');

    // 仅使用相对 cwd 命令，绝不包含硬编码用户目录或盘符路径。
    expect(agentsText).toContain('psb check --root .');
    expect(agentsText).toContain('psb build --root . --preview');
    expect(agentsText).toContain('psb verify --root .');
    expect(agentsText).toContain('psb deploy-check --root .');
    expect(agentsText).toContain('psb mcp --root .');
    expect(agentsText).not.toMatch(/[A-Za-z]:[/\\]|\/Users\/|\/home\//u);
    expect(agentsText).not.toContain(dir);

    // 必须明确声明 assets/originals/ 只读红线、零 GPS/零密钥及协作锁。
    expect(agentsText).toContain('assets/originals/');
    expect(agentsText).toMatch(/NEVER write|read-only/iu);
    expect(agentsText).toMatch(/GPS/u);
    expect(agentsText).toMatch(/psb_session_control|psb session begin/u);
    expect(agentsText).toContain('.studio/ai-policy.json');

    // 校验出厂 19 套技能卡完整存在且 sha256 与生成物一致。
    const keys = Object.keys(SKILL_FILES).sort();
    expect(keys).toEqual(EXPECTED_19_SKILLS.map((name) => `${name}/SKILL.md`).sort());

    for (const [key, file] of Object.entries(SKILL_FILES)) {
      const target = join(dir, '.agents', 'skills', ...key.split('/'));
      expect(existsSync(target), `缺技能卡：${key}`).toBe(true);
      const bytes = readFileSync(target);
      expect(createHash('sha256').update(bytes).digest('hex'), key).toBe(file.sha256);
      expect(bytes.toString('utf8'), key).toBe(file.content);
      expect(file.content, `${key} 应为 version: 4`).toMatch(/^version:\s*4\b/mu);
    }

    const manifest = JSON.parse(SHARED_VERSION_JSON) as {
      version: number;
      skillCount: number;
      skills: Record<string, string>;
    };
    expect(manifest.skillCount).toBe(19);
    expect(Object.keys(manifest.skills).sort()).toEqual([...EXPECTED_19_SKILLS].sort());
    expect(await readFile(join(dir, '.agents', '_shared', 'version.json'), 'utf8')).toBe(
      SHARED_VERSION_JSON,
    );

    // 校验新增与升级技能卡关键能力与过时否定表述清除。
    expect(SKILL_FILES['psb-prototype/SKILL.md']?.content).toContain('--psb-');
    expect(SKILL_FILES['psb-prototype/SKILL.md']?.content).toContain('psb_prototype_promote');
    expect(SKILL_FILES['psb-custom-block/SKILL.md']?.content).toContain('psb_custom_block_studio');
    expect(SKILL_FILES['psb-protect/SKILL.md']?.content).toContain('settings.mediaProtection');
    expect(SKILL_FILES['psb-protect/SKILL.md']?.content).not.toContain(
      '当前版本尚未内置自动生成可见水印',
    );
    expect(SKILL_FILES['psb-detail/SKILL.md']?.content).toContain('Asset.exif');
    expect(SKILL_FILES['psb-detail/SKILL.md']?.content).not.toContain(
      '当前版本尚未内置自动从照片文件读取相机 EXIF',
    );
    expect(SKILL_FILES['psb-site/SKILL.md']?.content).not.toContain('结束并保存');
  });

  it('出厂路由区分本地构建和公网部署，部署卡先查档再体检，公网验收后才记档', () => {
    const router = SKILL_FILES['psb-site/SKILL.md']?.content;
    expect(router).toMatch(/本地.*dist\/.*→ psb-publish/u);
    expect(router).toMatch(/公网部署.*覆盖更新.*线上排障.*→ psb-deploy/u);

    const card = SKILL_FILES['psb-deploy/SKILL.md']?.content;
    expect(card).toMatch(
      /psb_get_deployments.*psb deploy-check --platform.*psb_deploy_check.*--url .*psb_record_deployment/su,
    );
    expect(card).toMatch(/OAuth.*basePath.*上传.*覆盖.*回退/su);
    expect(card).toMatch(/全部通过.*psb_record_deployment.*verifyStatus: "passed"/u);
    expect(card).toContain('projectOrBucket');
    expect(card).toContain('user:pass@');
  });

  it('出厂部署卡按平台说明上传限制、更新清理与实操细则', () => {
    const card = SKILL_FILES['psb-deploy/SKILL.md']?.content;
    expect(card).toMatch(/超过 1,000 .*禁止.*拖拽.*wrangler pages deploy/u);
    expect(card).toContain('/:locale/assets/*');
    expect(card).toContain('git revert');
    expect(card).toContain('SupportSubDir: true');
    expect(card).toContain('--delete');
    expect(card).toContain('set-props');
    expect(card).toContain('coscli sync');
    expect(card).toContain('edgeone makers deploy');
    expect(card).toMatch(/staging.*拒绝导出/u);
    expect(card).toContain('staged: true');
    expect(card).toMatch(/failed.*warnings.*unverified.*verifyStatus: "passed"/u);
  });

  it('首笔提交将根目录 AGENTS.md 与 19 份技能卡一并写入 Git 历史', async () => {
    const dir = await freshDir('init-agents-git');
    dirs.push(dir);

    const { deps } = makeDeps(dir, { productionStyleFamilyRoots: [family.root] });
    const code = await main(['init', '--root', dir], deps);
    expect(code).toBe(0);

    const tree = await runGit(dir, ['ls-tree', '-r', '--name-only', 'HEAD']);
    expect(tree.exitCode).toBe(0);
    const tracked = tree.stdout.split(/\r?\n/u).filter(Boolean);
    expect(tracked).toContain('AGENTS.md');
    expect(tracked).toContain('.agents/_shared/version.json');
    expect(tracked).toContain('.agents/skills/psb-deploy/SKILL.md');
    expect(tracked).toContain('.agents/skills/psb-prototype/SKILL.md');
  });

  it('重复执行 psb init 严格幂等且不覆写用户已修改的 AGENTS.md 与技能卡', async () => {
    const dir = await freshDir('init-agents-idempotent');
    dirs.push(dir);

    const first = makeDeps(dir, { productionStyleFamilyRoots: [family.root] });
    expect(await main(['init', '--root', dir, '--no-commit'], first.deps)).toBe(0);

    const agentsPath = join(dir, 'AGENTS.md');
    const customAgentsContent = `${await readFile(agentsPath, 'utf8')}\n## Custom Site Note\nKeep warm paper tone.\n`;
    await writeFile(agentsPath, customAgentsContent, 'utf8');

    const siteSkillPath = join(dir, '.agents', 'skills', 'psb-site', 'SKILL.md');
    const customSkillContent = `${await readFile(siteSkillPath, 'utf8')}\n<!-- local custom rule -->\n`;
    await writeFile(siteSkillPath, customSkillContent, 'utf8');

    const second = makeDeps(dir, { productionStyleFamilyRoots: [family.root] });
    const secondCode = await main(
      ['init', '--root', dir, '--no-commit', '--name', 'Changed Name'],
      second.deps,
    );
    expect(secondCode).toBe(0);

    const secondEnvelope = JSON.parse(second.out.join('')) as InitEnvelope;
    expect(secondEnvelope.ok).toBe(true);
    expect(secondEnvelope.value?.noop).toBe(true);
    expect(secondEnvelope.value?.created).toEqual([]);

    expect(await readFile(agentsPath, 'utf8')).toBe(customAgentsContent);
    expect(await readFile(siteSkillPath, 'utf8')).toBe(customSkillContent);
  });
});
