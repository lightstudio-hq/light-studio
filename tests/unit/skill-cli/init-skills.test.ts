/**
 * init 的说明书落盘契约（ADR-0033 §2.1 + ADR-0036 §2.5）。
 *
 * `psb init` 要把 16 份 `SKILL.md` 写进用户项目的 `.agents/skills/`、
 * `_shared/version.json` 写进 `.agents/_shared/`（唯一真源，ADR-0040），
 * 内容与出厂生成物逐字节一致——这里从 `main()` 入口走真实流程，
 * 不 mock 写盘。生成物 `skills.generated.ts` 由 `scripts/gen-skills.mjs` 产出，
 * `skills:check` 保证它和 `.agents/skills/` 原稿一致，所以「与生成物一致」就是
 * 「与原稿一致」。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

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

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeDir(dir);
  }
});

interface InitEnvelope {
  readonly ok: boolean;
  readonly value?: { readonly created?: readonly string[] };
}

describe('init 写说明书出厂包（ADR-0033 §2.1 / ADR-0036）', () => {
  // 用受控资源库运行，避免依赖安装目录里有哪些风格族。
  let family: TestStyleFamily;
  beforeAll(async () => {
    family = await setupApprovedFamily();
  });
  afterAll(async () => {
    await family.cleanup();
  });

  it('19 份 SKILL.md 与 _shared/version.json 落盘，内容 sha256 与生成物一致', async () => {
    const dir = await freshDir('init-skills');
    dirs.push(dir);

    const { deps, out } = makeDeps(dir, { productionStyleFamilyRoots: [family.root] });
    const code = await main(['init', '--root', dir, '--no-commit'], deps);
    expect(code).toBe(0);

    // 出厂就是 19 份（1 守则 psb-site + 18 任务卡），一张不多一张不少。
    const keys = Object.keys(SKILL_FILES);
    expect(keys).toHaveLength(19);
    expect(keys).toContain('psb-site/SKILL.md');
    expect(keys).toContain('psb-custom-block/SKILL.md');
    expect(keys).toContain('psb-deploy/SKILL.md');
    expect(keys).toContain('psb-prototype/SKILL.md');

    for (const [key, file] of Object.entries(SKILL_FILES)) {
      const target = join(dir, '.agents', 'skills', ...key.split('/'));
      expect(existsSync(target), `缺文件：${key}`).toBe(true);
      const bytes = readFileSync(target);
      expect(createHash('sha256').update(bytes).digest('hex'), key).toBe(file.sha256);
      expect(bytes.toString('utf8'), key).toBe(file.content);
    }

    const manifest = join(dir, '.agents', '_shared', 'version.json');
    expect(await readFile(manifest, 'utf8')).toBe(SHARED_VERSION_JSON);

    // `created`（信封 value）要列出说明书：它同时是首笔提交的 stage 清单，
    // 漏了就意味着 `.agents/` 不进 Git（ADR-0033 §2.1 要求进）。
    const envelope = JSON.parse(out.join('')) as InitEnvelope;
    const created = envelope.value?.created ?? [];
    expect(created).toContain('.agents/skills/psb-site/SKILL.md');
    expect(created).toContain('.agents/_shared/version.json');

    // W16 / ADR-0114：全新项目拿到的 psb-audit 必须是三段验收流程，不是旧的 35 行体检卡。
    const audit = SKILL_FILES['psb-audit/SKILL.md'];
    expect(audit?.content).toContain('第一段 · 日常改动');
    expect(audit?.content).toContain('第二段 · 导出与上线前验收（发布前）');
    expect(audit?.content).toContain('第三段 · 上线后复查');
  });
});
