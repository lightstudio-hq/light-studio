/**
 * Track 1D 黑盒验收与回归测试（ADR-0111）：
 * 1. `ai-proposals.ts`：`.studio/ai-policy.json`、`.studio/ai-proposals/*.json` 读写/列表/删改、路径边界与 `computeContentRevision`；
 * 2. `proposal-engine.ts`：`classifyWriteIntent`、`shouldStageProposal`（`auto`/`tiered`/`staging`）、零写盘覆盖层校验、`If-Match` 并发冲突、`applyProposal` 选择性采纳与单意图 Git 提交、`discardProposal`；
 * 3. `elicitation.ts`：结构化 Elicitation 载荷 vs 纯文本编号列表兜底；
 * 4. MCP 工具：`psb_manage_proposals`、5 个既有 `tools/content.ts` 工具向后兼容及 5 个新增领域意图工具。
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  computeContentRevision,
  deleteProposal,
  listProposals,
  readAiPolicy,
  readPageDocuments,
  readProjectDocument,
  readProposal,
  writeAiPolicy,
  writeProjectV2,
  writeProposal,
  writeTextAtomic,
  type ProposalItem,
  type ProposalRecord,
  type SafetyTier,
} from '../../../packages/project-io/src/index.js';
import { createMcpServer, type JsonRpcResponse } from '../../../packages/skill-cli/src/index.js';
import {
  buildElicitationPayload,
  formatNumberedChoicesFallback,
  resolveElicitationSupport,
  supportsClientElicitation,
} from '../../../packages/skill-cli/src/mcp/elicitation.js';
import {
  applyProposal,
  classifyWriteIntent,
  discardProposal,
  shouldStageProposal,
  stageProposal,
  validateProposalOverlay,
} from '../../../packages/skill-cli/src/proposal-engine.js';
import { buildBlock, setupFamily, type FamilySetup } from '../templates/block-helpers.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { FIXED_NOW, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const EXISTING_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';

const createdDirs: string[] = [];
let testFamily: FamilySetup;

beforeAll(async () => {
  const hero = buildBlock({
    id: 'test-works-hero',
    html: '<section class="test-hero"><h2>{{text.heading}}</h2>{{#items}}<figure><img src="{{item.image}}" alt="{{item.alt}}"></figure>{{/items}}</section>',
    css: '.test-hero { padding: 16px; }',
  });
  hero.manifest.pageKinds = ['home', 'custom', 'gallery', 'about'];
  hero.manifest.inputs = [
    {
      name: 'featured',
      type: 'works',
      required: true,
      role: 'content',
      localizable: false,
      expand: 'cover',
    },
    {
      name: 'heading',
      type: 'text',
      required: false,
      role: 'content',
      localizable: true,
    },
  ];
  testFamily = await setupFamily({
    blocks: [{ build: hero }],
    family: (manifest) => {
      manifest.provenance.status = 'approved';
    },
  });
});

afterAll(async () => {
  await testFamily?.cleanup();
});

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'user.name=psb-test',
        '-c',
        'user.email=psb@test.local',
        ...args,
      ],
      { cwd, windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(String(stdout));
        } else {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr || error.message)}`));
        }
      },
    );
  });
}

async function createV2GitSite(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);

  // 对齐轻量化批准测试风格族，确保覆盖层与目录搜索在毫秒级完成。
  const proj = await readProjectDocument(root);
  if (!proj.ok || proj.value.kind !== 'v2') {
    throw new Error('expected v2 project');
  }
  await writeProjectV2(root, {
    ...proj.value.value,
    site: {
      ...proj.value.value.site,
      styleFamily: {
        id: testFamily.family.id,
        version: testFamily.family.version,
        digest: testFamily.family.digest,
      },
    },
  });

  // 初始化最小 .gitignore 与 Git 仓库供单意图提交校验。
  await writeTextAtomic(
    join(root, '.gitignore'),
    '.studio/\n.lock\n.preview/\n.drafts/\n.trash/\nchecks/\ndist/\n',
  );
  await runGit(['init', '-q'], root);
  await runGit(['add', '-A'], root);
  await runGit(['commit', '-q', '-m', 'psb init: fixture'], root);
  return root;
}

function parseToolJson(result: unknown): Record<string, unknown> {
  const record = result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return JSON.parse(record.content[0]?.text ?? '{}') as Record<string, unknown>;
}

async function callTool(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly data: Record<string, unknown> }> {
  const response = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })) as Extract<JsonRpcResponse, { result: unknown }>;
  const result = response.result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return {
    isError: result.isError === true,
    data: parseToolJson(result),
  };
}

function makeDepsFor(root: string) {
  let seq = 100;
  return makeDeps(root, {
    productionStyleFamilyRoots: [testFamily.root],
    runtimeVendorRoots: [],
    newId: () => {
      seq += 1;
      return `01JD8Q2W3X4Y5Z6A7B8C9D${String(seq).padStart(3, '0')}F`.slice(0, 26);
    },
  });
}

describe('ai-proposals.ts 仓库与 computeContentRevision 契约', () => {
  it('ai-policy 默认回退 tiered，支持原子持久化并拒绝非法档位', async () => {
    const root = await createV2GitSite('policy-repo');

    const initial = await readAiPolicy(root, () => FIXED_NOW);
    expect(initial.ok).toBe(true);
    if (initial.ok) {
      expect(initial.value).toEqual({
        version: 1,
        safetyTier: 'tiered',
        updatedAt: FIXED_NOW.toISOString(),
      });
    }

    const written = await writeAiPolicy(root, 'staging', () => FIXED_NOW);
    expect(written.ok).toBe(true);
    const reread = await readAiPolicy(root, () => FIXED_NOW);
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.safetyTier).toBe('staging');
    }

    const invalid = await writeAiPolicy(root, 'unsafe' as SafetyTier, () => FIXED_NOW);
    expect(invalid.ok).toBe(false);
  });

  it('暂存提案 CRUD 强制校验 ID 防止路径穿越，并按更新时间降序排列', async () => {
    const root = await createV2GitSite('proposals-crud');
    const badIds = ['../escape', 'sub/dir', 'a\\b', 'con', 'nul', '', 'bad id with space'];
    for (const badId of badIds) {
      const readBad = await readProposal(root, badId);
      expect(readBad.ok, `expected rejection for ${badId}`).toBe(false);
      const delBad = await deleteProposal(root, badId);
      expect(delBad.ok, `expected delete rejection for ${badId}`).toBe(false);
    }

    const p1: ProposalRecord = {
      version: 1,
      id: 'prop-older',
      title: '较早提案',
      status: 'pending',
      safetyTier: 'tiered',
      baseRevision: 'rev1',
      createdAt: '2026-10-18T00:00:00.000Z',
      updatedAt: '2026-10-18T00:00:00.000Z',
      items: [],
    };
    const p2: ProposalRecord = {
      ...p1,
      id: 'prop-newer',
      title: '较新提案',
      updatedAt: '2026-10-18T01:00:00.000Z',
    };

    expect((await writeProposal(root, p1)).ok).toBe(true);
    expect((await writeProposal(root, p2)).ok).toBe(true);

    const listed = await listProposals(root);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((p) => p.id)).toEqual(['prop-newer', 'prop-older']);
    }

    expect((await deleteProposal(root, 'prop-older')).ok).toBe(true);
    const missing = await readProposal(root, 'prop-older');
    expect(missing.ok).toBe(true);
    if (missing.ok) {
      expect(missing.value).toBeNull();
    }
  });

  it('computeContentRevision 对 project.json 与 content/** 确定性计算，忽略 JSON 排版/CRLF 与 .studio/**', async () => {
    const root = await createV2GitSite('content-revision');
    const revA = await computeContentRevision(root, () => FIXED_NOW);
    expect(revA.ok).toBe(true);
    if (!revA.ok) return;

    // 写入 .studio/ai-policy.json 不应改变内容指纹
    await writeAiPolicy(root, 'staging', () => FIXED_NOW);
    const revAfterStudio = await computeContentRevision(root, () => FIXED_NOW);
    expect(revAfterStudio.ok && revAfterStudio.value.revision).toBe(revA.value.revision);

    // 对 project.json 做键顺序重排与 CRLF 换行不应改变指纹
    const rawProject = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    const reversedKeys = Object.fromEntries(Object.entries(rawProject).reverse());
    await writeFile(
      join(root, 'project.json'),
      `${JSON.stringify(reversedKeys, null, 4).replace(/\n/gu, '\r\n')}\r\n`,
      'utf8',
    );
    const revAfterFormat = await computeContentRevision(root, () => FIXED_NOW);
    expect(revAfterFormat.ok && revAfterFormat.value.revision).toBe(revA.value.revision);

    // 实质性修改内容（如作品正文追加）必须改变指纹
    const workPath = join(root, 'content', 'works', `${EXISTING_WORK_ID}.md`);
    const workText = await readFile(workPath, 'utf8');
    await writeFile(workPath, `${workText}\n修订追加正文。\n`, 'utf8');
    const revAfterContentEdit = await computeContentRevision(root, () => FIXED_NOW);
    expect(revAfterContentEdit.ok).toBe(true);
    if (revAfterContentEdit.ok) {
      expect(revAfterContentEdit.value.revision).not.toBe(revA.value.revision);
    }
  });
});

describe('proposal-engine.ts 路由策略、零写盘校验、If-Match 守卫与提案落地', () => {
  it.each([
    ['update-copy-i18n', 1, undefined, 'small'],
    ['upsert-work', 1, undefined, 'small'],
    ['upsert-collection', 1, undefined, 'small'],
    ['update-site-theme', 1, undefined, 'small'],
    ['update-page-blocks', 1, { subOp: 'append' }, 'small'],
    ['update-page-blocks', 1, { subOp: 'replace_at' }, 'small'],
    ['update-page-blocks', 1, { subOp: 'patch_params' }, 'small'],
    ['update-page-blocks', 1, { subOp: 'replace_all' }, 'large'],
    ['update-page-blocks', 1, { subOp: 'reorder' }, 'large'],
    ['upsert-work', 5, undefined, 'large'],
    ['delete-work', 1, undefined, 'large'],
    ['delete-collection', 1, undefined, 'large'],
    ['delete-page', 1, undefined, 'large'],
    ['style-swap', 1, undefined, 'large'],
    ['promote-block', 1, undefined, 'large'],
    ['update-site-theme', 1, { mode: 'remap-blocks' }, 'large'],
  ] as const)('classifyWriteIntent(%s, %i, %o) -> %s', (op, count, opts, expected) => {
    expect(classifyWriteIntent(op, count, opts)).toBe(expected);
  });

  it.each([
    ['auto', 'small', false],
    ['auto', 'large', false],
    ['tiered', 'small', false],
    ['tiered', 'large', true],
    ['staging', 'small', true],
    ['staging', 'large', true],
  ] as const)('shouldStageProposal(%s, %s) -> %s', (tier, size, expected) => {
    expect(shouldStageProposal(tier, size)).toBe(expected);
  });

  it('零写盘覆盖层校验：合法变更可暂存且不改正式文件，非法变更被拦截', async () => {
    const root = await createV2GitSite('overlay-zero-disk');
    const { deps } = makeDepsFor(root);

    const beforeRev = await computeContentRevision(root, deps.now);
    expect(beforeRev.ok).toBe(true);
    if (!beforeRev.ok) return;

    const validItems: ProposalItem[] = [
      {
        id: 'item-theme',
        title: '调整站点主题色盘',
        operation: 'update-site-theme',
        targetKind: 'project',
        targetId: 'project',
        risk: 'low',
        patch: { theme: { palette: 'darkroom', fontPair: 'serif-editorial' } },
      },
      {
        id: 'item-copy',
        title: '更新站点名称',
        operation: 'update-copy-i18n',
        targetKind: 'project',
        targetId: 'project',
        risk: 'low',
        patch: { name: '新站名预览' },
      },
    ];

    const overlayOk = await validateProposalOverlay(root, validItems, deps);
    expect(overlayOk.ok).toBe(true);
    if (overlayOk.ok) {
      expect(overlayOk.overlay.passed).toBe(true);
    }

    const staged = await stageProposal(
      root,
      {
        title: '双项外观调整',
        items: validItems,
        expectedRevision: beforeRev.value.revision,
      },
      deps,
    );
    expect(staged.ok).toBe(true);

    // 确认正式盘面未发生任何变化
    const afterStageRev = await computeContentRevision(root, deps.now);
    expect(afterStageRev.ok && afterStageRev.value.revision).toBe(beforeRev.value.revision);
    const diskProject = await readProjectDocument(root);
    expect(diskProject.ok && diskProject.value.kind === 'v2').toBe(true);
    if (diskProject.ok && diskProject.value.kind === 'v2') {
      expect(diskProject.value.value.site.name).not.toBe('新站名预览');
    }

    // 非法 palette 应在覆盖层 Zod 校验阶段被拒绝，且不落盘任何提案
    const badItems: ProposalItem[] = [
      {
        id: 'item-bad',
        title: '非法色盘',
        operation: 'update-site-theme',
        targetKind: 'project',
        targetId: 'project',
        risk: 'low',
        patch: { theme: { palette: 'neon-invalid' } },
      },
    ];
    const stagedBad = await stageProposal(root, { title: '坏提案', items: badItems }, deps);
    expect(stagedBad.ok).toBe(false);
  });

  it('If-Match expectedRevision 冲突拦截、.lock 保护、选择性采纳与单意图 Git 提交、以及丢弃保护', async () => {
    const root = await createV2GitSite('apply-discard-lifecycle');
    const { deps } = makeDepsFor(root);
    const rev1 = await computeContentRevision(root, deps.now);
    expect(rev1.ok).toBe(true);
    if (!rev1.ok) return;

    // 1. 错误 expectedRevision 在暂存阶段即触发 revision-conflict
    const staleStage = await stageProposal(
      root,
      {
        title: '过期基准',
        items: [
          {
            id: 'item-1',
            title: '改色盘',
            operation: 'update-site-theme',
            targetKind: 'project',
            targetId: 'project',
            risk: 'low',
            patch: { theme: { palette: 'cinema' } },
          },
        ],
        expectedRevision: 'stale-revision-hash',
      },
      deps,
    );
    expect(staleStage.ok).toBe(false);
    if (!staleStage.ok) {
      expect(staleStage.failure).toMatchObject({
        errorKind: 'precondition',
        precondition: { reason: 'revision-conflict' },
        expectedRevision: 'stale-revision-hash',
        currentRevision: rev1.value.revision,
      });
    }

    // 2. 暂存含 2 个条目的提案 A 与 1 个待丢弃提案 B
    const propA = await stageProposal(
      root,
      {
        title: '主题与文案联动',
        items: [
          {
            id: 'it-theme',
            title: '切换暗房色盘',
            operation: 'update-site-theme',
            targetKind: 'project',
            targetId: 'project',
            risk: 'low',
            patch: { theme: { palette: 'darkroom' } },
          },
          {
            id: 'it-footer',
            title: '更新页脚文案',
            operation: 'update-copy-i18n',
            targetKind: 'project',
            targetId: 'project',
            risk: 'low',
            patch: { footer: { 'zh-CN': '已采纳页脚' } },
          },
        ],
      },
      deps,
    );
    expect(propA.ok).toBe(true);
    if (!propA.ok) return;

    const propB = await stageProposal(
      root,
      {
        title: '待丢弃提案',
        items: [
          {
            id: 'it-discard',
            title: '临时修改站名',
            operation: 'update-copy-i18n',
            targetKind: 'project',
            targetId: 'project',
            risk: 'low',
            patch: { name: '不应该出现的站名' },
          },
        ],
      },
      deps,
    );
    expect(propB.ok).toBe(true);
    if (!propB.ok) return;

    // 3. 外来活跃 .lock 存在时，applyProposal 必须拒绝且不写盘
    const lockPath = join(root, '.lock');
    await writeFile(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        host: 'other-client',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DLOCK',
      }),
      'utf8',
    );
    const lockedApply = await applyProposal(root, propA.value.proposal.id, ['it-theme'], deps);
    expect(lockedApply.ok).toBe(false);
    if (!lockedApply.ok) {
      expect(lockedApply.failure).toMatchObject({ errorKind: 'locked' });
    }
    await removeDir(lockPath);

    // 4. applyProposal 传错 expectedRevision 触发 revision-conflict
    const badIfMatch = await applyProposal(root, propA.value.proposal.id, ['it-theme'], deps, {
      expectedRevision: 'wrong-etag',
    });
    expect(badIfMatch.ok).toBe(false);
    if (!badIfMatch.ok) {
      expect(badIfMatch.failure).toMatchObject({
        errorKind: 'precondition',
        precondition: { reason: 'revision-conflict' },
      });
    }

    // 5. 选择性仅采纳 it-theme -> partially-applied + 单意图 Git 提交
    const beforeCommits = Number.parseInt(
      (await runGit(['rev-list', '--count', 'HEAD'], root)).trim(),
      10,
    );
    const partialRes = await applyProposal(root, propA.value.proposal.id, ['it-theme'], deps, {
      expectedRevision: rev1.value.revision,
    });
    expect(partialRes.ok).toBe(true);
    if (!partialRes.ok) return;

    expect(partialRes.value.proposal.status).toBe('partially-applied');
    expect(partialRes.value.proposal.appliedItemIds).toEqual(['it-theme']);
    expect(partialRes.value.proposal.baseRevision).toBe(partialRes.value.revision);
    expect(partialRes.value.proposal.baseRevision).not.toBe(rev1.value.revision);
    expect(partialRes.value.proposal.items.find((i) => i.id === 'it-footer')?.status).toBe(
      'pending',
    );
    expect(partialRes.value.commitId).toBeTruthy();

    const afterCommits = Number.parseInt(
      (await runGit(['rev-list', '--count', 'HEAD'], root)).trim(),
      10,
    );
    expect(afterCommits).toBe(beforeCommits + 1);
    const commitMsg = (await runGit(['log', '-1', '--pretty=%B'], root)).trim();
    expect(commitMsg).toContain('psb ai proposal apply:');
    // 提交说明不得含有 ISO 时间戳或 UUID
    expect(commitMsg).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u);

    const projAfterPartial = await readProjectDocument(root);
    expect(projAfterPartial.ok && projAfterPartial.value.kind === 'v2').toBe(true);
    if (projAfterPartial.ok && projAfterPartial.value.kind === 'v2') {
      expect(projAfterPartial.value.value.site.theme?.palette).toBe('darkroom');
      expect(projAfterPartial.value.value.site.footer['zh-CN']).not.toBe('已采纳页脚');
    }

    // 6. 此时用 propA 最初的过期 baseRevision 再采纳剩余项必须被 revision-conflict 拦截；
    // 不传 expectedRevision 时默认使用更新后的 proposal.baseRevision 应直接续接成功
    const staleSecond = await applyProposal(root, propA.value.proposal.id, ['it-footer'], deps, {
      expectedRevision: rev1.value.revision,
    });
    expect(staleSecond.ok).toBe(false);

    const completeRes = await applyProposal(root, propA.value.proposal.id, ['it-footer'], deps);
    expect(completeRes.ok).toBe(true);
    if (completeRes.ok) {
      expect(completeRes.value.proposal.status).toBe('applied');
      expect(completeRes.value.proposal.appliedItemIds).toEqual(['it-theme', 'it-footer']);
    }

    // 7. discardProposal 标记为 discarded 且绝不触碰正式项目文件；已 applied 的不可丢弃
    const revBeforeDiscard = await computeContentRevision(root, deps.now);
    const discarded = await discardProposal(root, propB.value.proposal.id, deps);
    expect(discarded.ok).toBe(true);
    if (discarded.ok) {
      expect(discarded.value.proposal.status).toBe('discarded');
      expect(discarded.value.proposal.items.every((i) => i.status === 'discarded')).toBe(true);
    }
    const revAfterDiscard = await computeContentRevision(root, deps.now);
    expect(revAfterDiscard.ok && revBeforeDiscard.ok).toBe(true);
    if (revAfterDiscard.ok && revBeforeDiscard.ok) {
      expect(revAfterDiscard.value.revision).toBe(revBeforeDiscard.value.revision);
    }

    const discardApplied = await discardProposal(root, propA.value.proposal.id, deps);
    expect(discardApplied.ok).toBe(false);
  });

  it('回归 2：覆盖层校验拦截 relation 断链错误，并在先写解绑后移入回收区顺序下干净删除作品/合集', async () => {
    const root = await createV2GitSite('overlay-relation-delete-order');
    const { deps } = makeDepsFor(root);
    const server = createMcpServer({ root, quiet: true, deps });

    // 在首页挂载一个引用 EXISTING_WORK_ID 的测试风格族板块
    const mountRes = await callTool(server, 2, 'psb_update_page_blocks', {
      pageId: HOME_PAGE_ID,
      operation: 'append',
      blocks: [
        {
          blockId: 'test-works-hero',
          familyId: testFamily.family.id,
          bindings: {
            featured: { type: 'works', workIds: [EXISTING_WORK_ID] },
            heading: { type: 'text', value: { 'zh-CN': '作品引用' } },
          },
        },
      ],
      noCommit: true,
    });
    expect(mountRes.isError, JSON.stringify(mountRes.data)).toBe(false);

    // 2a. 仅删除被引用的作品而未解除页面引用 -> 必须触发 relation 诊断 work.missing 拦截
    const danglingDelete = await validateProposalOverlay(
      root,
      [
        {
          id: 'del-dangling-work',
          title: '删除被引用的作品',
          operation: 'delete-work',
          targetKind: 'work',
          targetId: EXISTING_WORK_ID,
          risk: 'high',
        },
      ],
      deps,
    );
    expect(danglingDelete.ok).toBe(false);
    if (!danglingDelete.ok) {
      expect(danglingDelete.failure.errorKind).toBe('diagnostics');
      if (danglingDelete.failure.errorKind === 'diagnostics') {
        const codes = (danglingDelete.failure.diagnostics ?? []).map((d) => d.code);
        expect(codes).toContain('work.missing');
      }
    }

    // 2b. 先解除页面板块引用 + 同提案删除作品 -> 校验通过，且 applyProposal 按「先解绑写盘、再移入回收区」顺序成功
    const stagedClean = await stageProposal(
      root,
      {
        title: '先解绑再删除作品',
        items: [
          {
            id: 'unlink-page',
            title: '清空首页引用板块',
            operation: 'update-page-blocks',
            targetKind: 'page',
            targetId: HOME_PAGE_ID,
            risk: 'medium',
            patch: { blocks: [] },
          },
          {
            id: 'del-work',
            title: '删除已解绑作品',
            operation: 'delete-work',
            targetKind: 'work',
            targetId: EXISTING_WORK_ID,
            risk: 'high',
          },
        ],
      },
      deps,
    );
    expect(stagedClean.ok).toBe(true);
    if (!stagedClean.ok) return;

    const appliedClean = await applyProposal(
      root,
      stagedClean.value.proposal.id,
      ['unlink-page', 'del-work'],
      deps,
    );
    expect(appliedClean.ok).toBe(true);
    expect(existsSync(join(root, 'content', 'works', `${EXISTING_WORK_ID}.md`))).toBe(false);
  });
});

describe('elicitation.ts 能力探测、结构化载荷与纯文本编号兜底', () => {
  it('supportsClientElicitation 与 resolveElicitationSupport 准确识别客户端能力', () => {
    expect(supportsClientElicitation(undefined)).toBe(false);
    expect(supportsClientElicitation({})).toBe(false);
    expect(supportsClientElicitation({ elicitation: false })).toBe(false);
    expect(supportsClientElicitation({ elicitation: null })).toBe(false);
    expect(supportsClientElicitation({ elicitation: {} })).toBe(true);
    expect(supportsClientElicitation({ elicitation: true })).toBe(true);

    expect(resolveElicitationSupport(undefined)).toBe(false);
    expect(resolveElicitationSupport({})).toBe(false);
    expect(resolveElicitationSupport({ supportsElicitation: true })).toBe(true);
  });

  it('supportsElicitation 为 true 输出标准 JSON Schema 载荷，为 false 自动退化纯文本编号列表', () => {
    const input = {
      title: '选择首页布局风格',
      prompt: '请确定首屏板块的展示密度：',
      fieldName: 'layoutMode',
      defaultOptionId: 'airy',
      options: [
        { id: 'airy', label: '呼吸感留白', description: '大图留白优先' },
        { id: 'dense', label: '紧凑网格', description: '一屏展示更多作品' },
      ],
    };

    const structured = buildElicitationPayload(input, true);
    expect(structured.mode).toBe('elicitation');
    expect(structured.supportsElicitation).toBe(true);
    if (structured.mode === 'elicitation') {
      expect(structured.elicitation.message).toContain('选择首页布局风格');
      expect(structured.elicitation.requestedSchema).toMatchObject({
        type: 'object',
        required: ['layoutMode'],
        properties: {
          layoutMode: {
            type: 'string',
            enum: ['airy', 'dense'],
            default: 'airy',
          },
        },
      });
      expect(structured.fallbackText).toContain('1. 呼吸感留白');
    }

    const multi = buildElicitationPayload({ ...input, allowMultiple: true }, true);
    expect(multi.mode).toBe('elicitation');
    if (multi.mode === 'elicitation') {
      expect(multi.elicitation.requestedSchema).toMatchObject({
        properties: {
          layoutMode: {
            type: 'array',
            items: { type: 'string', enum: ['airy', 'dense'] },
            default: ['airy'],
          },
        },
      });
    }

    const fallback = buildElicitationPayload(input, false);
    expect(fallback.mode).toBe('text-fallback');
    expect(fallback.supportsElicitation).toBe(false);
    expect(fallback.fallbackText).toContain('1. 呼吸感留白 - 大图留白优先 [默认] [id: airy]');
    expect(fallback.fallbackText).toContain('2. 紧凑网格 - 一屏展示更多作品 [id: dense]');
    expect(fallback.fallbackText).toContain('请回复对应的编号或选项 id');
    expect(formatNumberedChoicesFallback({ ...input, allowMultiple: true })).toContain('可多选');
  });
});

describe('MCP psb_manage_proposals 与 tools/content.ts 向后兼容及新增领域工具', () => {
  it('tools/list 注册 psb_manage_proposals 及全部 5 个新增领域工具且保留既有 5 个内容工具', async () => {
    const root = await createV2GitSite('mcp-tools-list');
    const { deps } = makeDepsFor(root);
    const server = createMcpServer({ root, quiet: true, deps });

    const listRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const names = (listRes.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);

    for (const expectedName of [
      'psb_list_pages_and_collections',
      'psb_create_work',
      'psb_manage_collection',
      'psb_update_page_blocks',
      'psb_update_site_theme',
      'psb_upsert_works_and_collections',
      'psb_manage_pages_and_nav',
      'psb_compose_page_blocks',
      'psb_update_copy_and_i18n',
      'psb_style_and_protection',
      'psb_manage_proposals',
    ]) {
      expect(names).toContain(expectedName);
    }
  });

  it('既有 5 个内容工具在 auto / tiered / staging 档位与 dryRun / expectedRevision 下完整工作', async () => {
    const root = await createV2GitSite('mcp-content-compat');
    const { deps } = makeDepsFor(root);
    const server = createMcpServer({ root, quiet: true, deps });

    // 1. psb_list_pages_and_collections 返回 currentRevision
    const initialList = await callTool(server, 1, 'psb_list_pages_and_collections', {});
    expect(initialList.isError).toBe(false);
    const rev0 = initialList.data['currentRevision'] as string;
    expect(rev0).toMatch(/^[a-f0-9]{64}$/u);

    // 2. dryRun=true 不写盘、不入箱
    const dryTheme = await callTool(server, 2, 'psb_update_site_theme', {
      palette: 'cinema',
      dryRun: true,
    });
    expect(dryTheme.isError).toBe(false);
    expect(dryTheme.data['dryRun']).toBe(true);
    expect(dryTheme.data['staged']).toBe(false);
    expect(dryTheme.data['wouldStage']).toBe(false);

    // 3. tiered 档位下：小改（改主题 / 建合集 / 建单图作品）直接生效
    const colRes = await callTool(server, 3, 'psb_manage_collection', {
      action: 'create',
      name: '静物集',
      noCommit: true,
    });
    expect(colRes.isError).toBe(false);
    const colId = (colRes.data['collection'] as { id: string }).id;

    // 传入过期 rev0（已被建合集刷新）触发 If-Match 冲突
    const staleTheme = await callTool(server, 4, 'psb_update_site_theme', {
      palette: 'paper',
      expectedRevision: rev0,
      noCommit: true,
    });
    expect(staleTheme.isError).toBe(true);
    expect(staleTheme.data['details']).toMatchObject({
      errorKind: 'precondition',
      precondition: { reason: 'revision-conflict' },
    });

    // 建新素材供 psb_create_work 使用
    const extraPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
      'base64',
    );
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    await writeFile(join(root, 'assets', 'originals', `${'a'.repeat(64)}.png`), extraPng);
    const assetsPath = join(root, 'content', 'assets.json');
    const assets = JSON.parse(await readFile(assetsPath, 'utf8')) as Array<Record<string, unknown>>;
    const newAssetId = '01JD8Q2W3X4Y5Z6A7B8C9DAS99';
    assets.push({
      id: newAssetId,
      sha256: 'a'.repeat(64),
      bytes: extraPng.byteLength,
      mime: 'image/png',
      width: 1,
      height: 1,
      originalPath: `assets/originals/${'a'.repeat(64)}.png`,
      importedAt: FIXED_NOW.toISOString(),
      title: '新增素材',
      text: { 'zh-CN': '新增素材' },
      exif: null,
      params: [],
    });
    await writeTextAtomic(assetsPath, `${JSON.stringify(assets, null, 2)}\n`);

    const workRes = await callTool(server, 5, 'psb_create_work', {
      assetIds: [newAssetId],
      title: '山风',
      collectionId: colId,
      noCommit: true,
    });
    expect(workRes.isError).toBe(false);
    expect(workRes.data['kind']).toBe('single');

    // 4. tiered 档位下：大改（psb_update_page_blocks operation='replace_all'）自动暂存提案
    const stagedReplace = await callTool(server, 7, 'psb_update_page_blocks', {
      pageId: HOME_PAGE_ID,
      operation: 'replace_all',
      blocks: [
        {
          blockId: 'test-works-hero',
          familyId: testFamily.family.id,
          bindings: {
            featured: { type: 'works', workIds: [EXISTING_WORK_ID] },
            heading: { type: 'text', value: { 'zh-CN': '新首页标题' } },
          },
        },
      ],
      noCommit: true,
    });
    expect(stagedReplace.isError, JSON.stringify(stagedReplace.data)).toBe(false);
    expect(stagedReplace.data['staged']).toBe(true);
    expect(stagedReplace.data['event']).toMatchObject({ type: 'proposal.created' });
    const propId = stagedReplace.data['proposalId'] as string;

    // 5. psb_manage_proposals 人工门禁（ADR-0115）：禁止 MCP set_policy 与非 auto 档 apply；
    //    保留 get_policy / list / inspect / discard 与 auto 档位 apply
    const inspectRes = await callTool(server, 8, 'psb_manage_proposals', {
      action: 'inspect',
      proposalId: propId,
    });
    expect(inspectRes.isError).toBe(false);
    expect(inspectRes.data['isStale']).toBe(false);

    const blockedApplyTiered = await callTool(server, 90, 'psb_manage_proposals', {
      action: 'apply',
      proposalId: propId,
      noCommit: true,
    });
    expect(blockedApplyTiered.isError).toBe(true);
    expect(blockedApplyTiered.data['details']).toMatchObject({
      errorKind: 'precondition',
      precondition: { reason: 'human-approval-required', path: '.studio/ai-policy.json' },
    });

    const blockedSetPolicy = await callTool(server, 91, 'psb_manage_proposals', {
      action: 'set_policy',
      safetyTier: 'auto',
    });
    expect(blockedSetPolicy.isError).toBe(true);
    expect(blockedSetPolicy.data['details']).toMatchObject({
      errorKind: 'precondition',
      precondition: { reason: 'human-only-policy', path: '.studio/ai-policy.json' },
    });

    // 模拟人类在工作台界面切换至 auto 后，MCP apply 允许执行
    await writeAiPolicy(root, 'auto', deps.now);
    const applyRes = await callTool(server, 9, 'psb_manage_proposals', {
      action: 'apply',
      proposalId: propId,
      noCommit: true,
    });
    expect(applyRes.isError).toBe(false);
    expect(applyRes.data['event']).toMatchObject({
      type: 'proposal.resolved',
      proposalId: propId,
      status: 'applied',
    });

    const pagesAfterApply = await readPageDocuments(root);
    const homeAfter = pagesAfterApply.find((p) => p.value.id === HOME_PAGE_ID);
    expect(homeAfter?.kind === 'v2' && homeAfter.value.layout.blocks.length).toBe(1);

    // 人类切到 staging 后，小改主题必须进提案箱且 MCP apply 同样被拒
    const setStaging = await writeAiPolicy(root, 'staging', deps.now);
    expect(setStaging.ok).toBe(true);

    const stagedTheme = await callTool(server, 11, 'psb_update_site_theme', {
      palette: 'paper',
      noCommit: true,
    });
    expect(stagedTheme.isError).toBe(false);
    expect(stagedTheme.data['staged']).toBe(true);

    const blockedApplyStaging = await callTool(server, 111, 'psb_manage_proposals', {
      action: 'apply',
      proposalId: stagedTheme.data['proposalId'],
      noCommit: true,
    });
    expect(blockedApplyStaging.isError).toBe(true);
    expect(blockedApplyStaging.data['details']).toMatchObject({
      errorKind: 'precondition',
      precondition: { reason: 'human-approval-required', path: '.studio/ai-policy.json' },
    });

    // 丢弃该提案
    const discardTheme = await callTool(server, 12, 'psb_manage_proposals', {
      action: 'discard',
      proposalId: stagedTheme.data['proposalId'],
    });
    expect(discardTheme.isError).toBe(false);
    expect(discardTheme.data['event']).toMatchObject({
      type: 'proposal.resolved',
      status: 'discarded',
    });
  }, 60_000);

  it('5 个新增领域意图工具覆盖作品合集、页面导航、版式局部微调/追问、多语文案与防盗水印', async () => {
    const root = await createV2GitSite('mcp-domain-tools');
    const { deps } = makeDepsFor(root);
    const server = createMcpServer({ root, quiet: true, deps });

    // 先由人类侧策略写入 auto，直接测试领域工具写盘语义，随后再测 tiered 暂存分支
    await writeAiPolicy(root, 'auto', deps.now);

    // 1. psb_upsert_works_and_collections：更新既有作品 + 新建合集
    const upsertRes = await callTool(server, 2, 'psb_upsert_works_and_collections', {
      works: [{ id: EXISTING_WORK_ID, title: '微光重构' }],
      collections: [{ name: '精选系列', workIds: [EXISTING_WORK_ID] }],
      noCommit: true,
    });
    expect(upsertRes.isError, JSON.stringify(upsertRes.data)).toBe(false);
    expect(upsertRes.data['staged']).toBe(false);

    // 2. psb_manage_pages_and_nav：建新页 + 阻止删除首页
    const createPageRes = await callTool(server, 3, 'psb_manage_pages_and_nav', {
      action: 'create_page',
      kind: 'about',
      title: '关于摄影师',
      inNavigation: true,
      noCommit: true,
    });
    expect(createPageRes.isError, JSON.stringify(createPageRes.data)).toBe(false);

    const deleteHomeRes = await callTool(server, 4, 'psb_manage_pages_and_nav', {
      action: 'delete_page',
      pageId: HOME_PAGE_ID,
      noCommit: true,
    });
    expect(deleteHomeRes.isError).toBe(true);

    // 3. psb_compose_page_blocks：elicit_layout 追问兜底 + 挂载板块后做 patch_params
    const elicitRes = await callTool(server, 5, 'psb_compose_page_blocks', {
      operation: 'elicit_layout',
      elicitationTitle: '选择画廊排版',
      elicitationOptions: [
        { id: 'grid', label: '等宽网格' },
        { id: 'masonry', label: '瀑布流' },
      ],
      defaultOptionId: 'grid',
    });
    expect(elicitRes.isError).toBe(false);
    expect(elicitRes.data['mode']).toBe('text-fallback');
    expect(elicitRes.data['fallbackText']).toContain('1. 等宽网格 [默认] [id: grid]');

    const customInstanceId = '01JD8Q2W3X4Y5Z6A7B8C9D0055';
    const appendRes = await callTool(server, 7, 'psb_compose_page_blocks', {
      pageId: HOME_PAGE_ID,
      operation: 'append',
      blocks: [
        {
          instanceId: customInstanceId,
          blockId: 'test-works-hero',
          familyId: testFamily.family.id,
          bindings: {
            featured: { type: 'works', workIds: [EXISTING_WORK_ID] },
            heading: { type: 'text', value: { 'zh-CN': '导语' } },
          },
        },
      ],
      noCommit: true,
    });
    expect(appendRes.isError, JSON.stringify(appendRes.data)).toBe(false);

    // 切回 tiered 后验证 patch_params 作为小改直接生效
    await writeAiPolicy(root, 'tiered', deps.now);
    const patchRes = await callTool(server, 9, 'psb_compose_page_blocks', {
      pageId: HOME_PAGE_ID,
      operation: 'patch_params',
      instanceId: customInstanceId,
      pageHeading: 'hide',
      noCommit: true,
    });
    expect(patchRes.isError, JSON.stringify(patchRes.data)).toBe(false);
    expect(patchRes.data['staged']).toBe(false);

    // 4. psb_update_copy_and_i18n：多语文案 + 语言切换器 + 不存在目标拦截
    const missingCopyRes = await callTool(server, 100, 'psb_update_copy_and_i18n', {
      updates: [
        {
          targetKind: 'work',
          targetId: '01JD8Q2W3X4Y5Z6A7B8C9DFFFF',
          title: '不存在的作品',
        },
      ],
      noCommit: true,
    });
    expect(missingCopyRes.isError).toBe(true);
    expect(missingCopyRes.data['details']).toMatchObject({
      errorKind: 'precondition',
      precondition: { reason: 'not-found' },
    });

    const missingPageCopyRes = await callTool(server, 101, 'psb_update_copy_and_i18n', {
      updates: [
        {
          targetKind: 'page',
          targetId: '01JD8Q2W3X4Y5Z6A7B8C9DFFFF',
          title: '不存在的页面',
        },
      ],
      noCommit: true,
    });
    expect(missingPageCopyRes.isError).toBe(true);

    const copyRes = await callTool(server, 10, 'psb_update_copy_and_i18n', {
      updates: [
        {
          targetKind: 'project',
          name: '光影档案室',
          localeSwitcher: 'header-inline',
        },
        {
          targetKind: 'work',
          targetId: EXISTING_WORK_ID,
          text: { 'zh-CN': '清晨薄雾', en: 'Morning Mist' },
        },
      ],
      noCommit: true,
    });
    expect(copyRes.isError, JSON.stringify(copyRes.data)).toBe(false);

    // 5. psb_style_and_protection：主题 + 防盗水印配置
    const styleProtRes = await callTool(server, 11, 'psb_style_and_protection', {
      theme: { palette: 'darkroom', buttonKit: 'minimal-rail' },
      defaultLightbox: false,
      mediaProtection: {
        rightClickNotice: true,
        watermark: { enabled: true, position: 'bottom-right', opacity: 0.45 },
      },
      noCommit: true,
    });
    expect(styleProtRes.isError, JSON.stringify(styleProtRes.data)).toBe(false);

    const finalProject = await readProjectDocument(root);
    expect(finalProject.ok && finalProject.value.kind === 'v2').toBe(true);
    if (finalProject.ok && finalProject.value.kind === 'v2') {
      expect(finalProject.value.value.site.name).toBe('光影档案室');
      expect(finalProject.value.value.site.theme?.palette).toBe('darkroom');
      expect(finalProject.value.value.settings.defaultLightbox).toBe(false);
      expect(finalProject.value.value.settings.localeSwitcher).toBe('header-inline');
    }
    expect(existsSync(join(root, '.studio', 'ai-policy.json'))).toBe(true);
  }, 60_000);
});
