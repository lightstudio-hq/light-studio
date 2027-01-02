import { existsSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  aiProposalsDirPath,
  deleteProposal,
  listProposals,
  readProposal,
  studioDirPath,
  writeProposal,
  type ProposalRecord,
} from '../../../packages/project-io/src/index.js';
import { ULID, makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeTempDir(dir);
  }
});

function baseProposal(items: ProposalRecord['items'], id = 'prop-w03-test'): ProposalRecord {
  return {
    version: 1,
    id,
    title: 'W-03 提案 targetId 校验',
    status: 'pending',
    safetyTier: 'tiered',
    baseRevision: 'a'.repeat(64),
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    items,
  };
}

describe('ai-proposals parseProposalItem targetId validation (W-03)', () => {
  it('rejects path traversal and non-ULID targetId for work/page/collection/asset targets', async () => {
    const root = await makeTempDir('ai-proposals-w03', dirs);
    await writeSampleProject(root);

    const ulidKinds = ['work', 'page', 'collection', 'asset'] as const;
    const badIds = ['../../outside', '../escape', 'not-a-ulid', 'a/b', ''];
    for (const targetKind of ulidKinds) {
      for (const badId of badIds) {
        const res = await writeProposal(
          root,
          baseProposal([
            {
              id: 'item-1',
              title: '非法目标',
              operation: 'upsert-work',
              targetKind,
              targetId: badId,
              risk: 'low',
            },
          ]),
        );
        expect(res.ok, `${targetKind}:${badId} must be rejected`).toBe(false);
      }
    }
  });

  it('accepts ULID targetId for work/page/collection/asset and slug/key targetId for project/block/deploy', async () => {
    const root = await makeTempDir('ai-proposals-w03-ok', dirs);
    await writeSampleProject(root);

    const record = baseProposal([
      {
        id: 'item-work',
        title: '更新作品',
        operation: 'upsert-work',
        targetKind: 'work',
        targetId: ULID,
        risk: 'low',
      },
      {
        id: 'item-page',
        title: '更新页面',
        operation: 'upsert-page',
        targetKind: 'page',
        targetId: ULID,
        risk: 'low',
      },
      {
        id: 'item-col',
        title: '更新合集',
        operation: 'upsert-collection',
        targetKind: 'collection',
        targetId: ULID,
        risk: 'low',
      },
      {
        id: 'item-asset',
        title: '更新素材',
        operation: 'curate-media',
        targetKind: 'asset',
        targetId: ULID,
        risk: 'low',
      },
      {
        id: 'item-proj',
        title: '改主题',
        operation: 'update-site-theme',
        targetKind: 'project',
        targetId: 'project.json',
        risk: 'low',
      },
      {
        id: 'item-block',
        title: '转正板块',
        operation: 'promote-block',
        targetKind: 'block',
        targetId: 'custom-gallery-grid',
        risk: 'medium',
      },
      {
        id: 'item-deploy',
        title: '记录发布',
        operation: 'record-deployment',
        targetKind: 'deploy',
        targetId: 'cloudflare-pages',
        risk: 'low',
      },
    ]);

    const written = await writeProposal(root, record);
    expect(written.ok).toBe(true);
    const reread = await readProposal(root, record.id);
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value?.items).toHaveLength(7);
    }
  });
});

describe('ai-proposals symlink and dangling-link containment (A-5)', () => {
  it('rejects write/read/delete/list when .studio is symlinked outside root before ai-proposals exists', async () => {
    const root = await makeTempDir('ai-proposals-a5-dir-root', dirs);
    const outside = await makeTempDir('ai-proposals-a5-dir-outside', dirs);
    await writeSampleProject(root);

    const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(outside, studioDirPath(root), dirLinkType);

    const record = baseProposal(
      [
        {
          id: 'item-1',
          title: '越界写入探测',
          operation: 'update-site-theme',
          targetKind: 'project',
          targetId: 'project.json',
          risk: 'low',
        },
      ],
      'prop-a5-escape',
    );

    expect((await writeProposal(root, record)).ok).toBe(false);
    expect((await readProposal(root, record.id)).ok).toBe(false);
    expect((await deleteProposal(root, record.id)).ok).toBe(false);
    expect((await listProposals(root)).ok).toBe(false);
    expect(existsSync(join(outside, 'ai-proposals'))).toBe(false);
  });

  it('rejects dangling symlink at .studio/ai-proposals/<id>.json for read/write/delete', async () => {
    const root = await makeTempDir('ai-proposals-a5-dangling-root', dirs);
    const outside = await makeTempDir('ai-proposals-a5-dangling-outside', dirs);
    await writeSampleProject(root);

    const proposalsDir = aiProposalsDirPath(root);
    await mkdir(proposalsDir, { recursive: true });
    const danglingTarget = join(outside, 'nonexistent-secret.json');
    const danglingLink = join(proposalsDir, 'prop-a5-dangling.json');

    try {
      await symlink(danglingTarget, danglingLink, 'file');
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        // 无开发者模式的 Windows 用指向不存在外部路径的 junction 构造等价悬空符号链接。
        await symlink(danglingTarget, danglingLink, 'junction');
      } else {
        throw error;
      }
    }

    const record = baseProposal(
      [
        {
          id: 'item-1',
          title: '悬空软链探测',
          operation: 'update-site-theme',
          targetKind: 'project',
          targetId: 'project.json',
          risk: 'low',
        },
      ],
      'prop-a5-dangling',
    );

    expect((await writeProposal(root, record)).ok).toBe(false);
    expect((await readProposal(root, record.id)).ok).toBe(false);
    expect((await deleteProposal(root, record.id)).ok).toBe(false);
    expect(existsSync(danglingTarget)).toBe(false);
  });
});
