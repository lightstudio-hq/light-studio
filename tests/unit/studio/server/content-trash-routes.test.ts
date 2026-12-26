/**
 * 统一回收站服务端路由测试（ADR-0121 / studio-http.md §8.1）：
 * - GET /api/trash 聚合四类条目、分类过滤与非法 kind 拒绝
 * - POST /api/trash/:kind/:id/restore 作品/合集/页面恢复往返、缺原片拦截、Git 隔离提交
 * - POST /api/trash/:kind/:id/purge 严格 { confirm: true, permanent: true } 二次确认与单条清理
 * - HTTP 423 AI 会话锁保护
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { api, gitCommitCount, makePng, startServerOnV2Site, stopServer } from './helpers.js';

const ASSET_1 = '01JD8Q2W3X4Y5Z6A7B8C9DB001';
const ASSET_RAW = '01JD8Q2W3X4Y5Z6A7B8C9DB002';
const WORK_1 = '01JD8Q2W3X4Y5Z6A7B8C9DB011';
const COL_1 = '01JD8Q2W3X4Y5Z6A7B8C9DB021';
const PAGE_CUSTOM = '01JD8Q2W3X4Y5Z6A7B8C9DB031';

function sha256Bytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function seedContentEntities(root: string, commitSeed = false): Promise<void> {
  const originalsDir = join(root, 'assets', 'originals');
  await mkdir(originalsDir, { recursive: true });
  const bytes1 = makePng(8, 8, 90);
  const bytesRaw = makePng(8, 8, 180);
  const sha1 = sha256Bytes(bytes1);
  const shaRaw = sha256Bytes(bytesRaw);
  const rel1 = `assets/originals/${sha1}.png`;
  const relRaw = `assets/originals/${shaRaw}.png`;
  await writeFile(join(root, rel1), bytes1);
  await writeFile(join(root, relRaw), bytesRaw);

  const existingAssetsRaw = existsSync(join(root, 'content', 'assets.json'))
    ? (JSON.parse(await readFile(join(root, 'content', 'assets.json'), 'utf8')) as unknown[])
    : [];
  const nextAssets = [
    ...existingAssetsRaw,
    {
      id: ASSET_1,
      sha256: sha1,
      originalPath: rel1,
      mime: 'image/png',
      width: 8,
      height: 8,
      bytes: bytes1.length,
      importedAt: '2026-12-01T00:00:00.000Z',
      title: '山谷晨雾',
      text: { 'zh-CN': '山谷' },
      exif: null,
      params: [],
    },
    {
      id: ASSET_RAW,
      sha256: shaRaw,
      originalPath: relRaw,
      mime: 'image/png',
      width: 8,
      height: 8,
      bytes: bytesRaw.length,
      importedAt: '2026-12-01T00:00:00.000Z',
      title: '闲置原片',
      text: {},
      exif: null,
      params: [],
    },
  ];
  await mkdir(join(root, 'content', 'works'), { recursive: true });
  await mkdir(join(root, 'content', 'pages'), { recursive: true });
  await writeFile(
    join(root, 'content', 'assets.json'),
    `${JSON.stringify(nextAssets, null, 2)}\n`,
    'utf8',
  );

  await writeFile(
    join(root, 'content', 'works', `${WORK_1}.md`),
    [
      '---',
      `id: ${WORK_1}`,
      'kind: single',
      `assetId: ${ASSET_1}`,
      'title: 山谷单图',
      'text: {}',
      'customFields: []',
      'createdAt: 2026-12-01T00:00:00.000Z',
      '---',
      '',
    ].join('\n'),
    'utf8',
  );

  const existingCols = existsSync(join(root, 'content', 'collections.json'))
    ? (JSON.parse(await readFile(join(root, 'content', 'collections.json'), 'utf8')) as unknown[])
    : [];
  await writeFile(
    join(root, 'content', 'collections.json'),
    `${JSON.stringify(
      [
        ...existingCols,
        {
          id: COL_1,
          parentId: null,
          name: '测试合集',
          order: 9,
          workIds: [WORK_1],
        },
      ],
      null,
      2,
    )}\n`,
    'utf8',
  );

  await writeFile(
    join(root, 'content', 'pages', `${PAGE_CUSTOM}.md`),
    [
      '---',
      JSON.stringify(
        {
          id: PAGE_CUSTOM,
          kind: 'custom',
          parentId: null,
          title: '临时说明页',
          intro: {},
          inNavigation: false,
          order: 5,
          withdrawn: false,
          layout: {
            mode: 'blocks',
            pageHeading: 'show',
            blocks: [],
            chrome: { navigation: 'neutral', footer: 'neutral' },
          },
        },
        null,
        2,
      ),
      '---',
      '',
      '测试正文',
    ].join('\n'),
    'utf8',
  );

  if (commitSeed) {
    execFileSync('git', ['add', 'content/'], { cwd: root, windowsHide: true });
    execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@local', 'commit', '-m', 'seed content'],
      { cwd: root, windowsHide: true },
    );
  }
}

function writeSessionLock(root: string): Promise<void> {
  return writeFile(
    join(root, '.lock'),
    JSON.stringify({
      pid: process.pid,
      host: 'LOCAL-AI',
      startedAt: '2026-12-21T00:00:00.000Z',
      appVersion: '0.1.0-ai',
      mode: 'session',
      sessionId: 'sess-ai-trash',
    }),
    'utf8',
  );
}

describe('统一回收站服务端路由（ADR-0121）', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
  });

  it('完整覆盖四类列表、恢复、Git 提交、缺原片拦截与二次确认清理', async () => {
    const started = await startServerOnV2Site('content-trash-full', { git: true });
    cleanups.push(() => stopServer(started.server, started.root));
    const { server, root } = started;
    expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
      ok: true,
    });
    await seedContentEntities(root, true);

    // 分别软删除：原片、作品、合集、页面
    expect(
      (
        await api(server, 'POST', `/api/content/asset/${ASSET_RAW}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });
    expect(
      (
        await api(server, 'POST', `/api/content/work/${WORK_1}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });
    expect(
      (
        await api(server, 'POST', `/api/content/collection/${COL_1}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });
    expect(
      (
        await api(server, 'POST', `/api/content/page/${PAGE_CUSTOM}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });

    // GET /api/trash 应汇总全部 4 条并支持分类过滤
    const allRes = await api(server, 'GET', '/api/trash');
    expect(allRes.status).toBe(200);
    const allJson = allRes.json() as {
      ok: boolean;
      value: {
        items: Array<{ kind: string; id: string; fileMissing: boolean }>;
        counts: { all: number; asset: number; work: number; collection: number; page: number };
      };
    };
    expect(allJson.ok).toBe(true);
    expect(allJson.value.counts).toEqual({ all: 4, asset: 1, work: 1, collection: 1, page: 1 });
    expect(allJson.value.items.every((item) => item.fileMissing === false)).toBe(true);

    const onlyPage = (await api(server, 'GET', '/api/trash?kind=page')).json() as {
      ok: boolean;
      value: { items: Array<{ id: string }> };
    };
    expect(onlyPage.value.items.map((x) => x.id)).toEqual([PAGE_CUSTOM]);

    const badKind = (await api(server, 'GET', '/api/trash?kind=unknown')).json();
    expect(badKind).toMatchObject({ ok: false, errorKind: 'usage' });

    // 先将原片 ASSET_1 也移入回收站，再尝试恢复 WORK_1 → 应报 missing-asset
    expect(
      (
        await api(server, 'POST', `/api/content/asset/${ASSET_1}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });
    const blockedWork = (
      await api(server, 'POST', `/api/trash/works/${WORK_1}/restore`, {
        body: { confirm: true },
      })
    ).json();
    expect(blockedWork).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'missing-asset' },
      missingAssetIds: [ASSET_1],
    });

    // 先恢复原片 ASSET_1，再依次恢复作品、合集、页面，并核验产生 Git 隔离提交
    expect(
      (
        await api(server, 'POST', `/api/trash/assets/${ASSET_1}/restore`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });

    const commitsBefore = gitCommitCount(root);
    const workRestore = (
      await api(server, 'POST', `/api/trash/works/${WORK_1}/restore`, {
        body: { confirm: true },
      })
    ).json();
    expect(workRestore).toMatchObject({ ok: true, value: { kind: 'work', id: WORK_1 } });
    expect(existsSync(join(root, 'content', 'works', `${WORK_1}.md`))).toBe(true);

    const colRestore = (
      await api(server, 'POST', `/api/trash/collections/${COL_1}/restore`, {
        body: { confirm: true },
      })
    ).json();
    expect(colRestore).toMatchObject({ ok: true, value: { kind: 'collection', id: COL_1 } });

    const pageRestore = (
      await api(server, 'POST', `/api/trash/pages/${PAGE_CUSTOM}/restore`, {
        body: { confirm: true },
      })
    ).json();
    expect(pageRestore).toMatchObject({
      ok: true,
      value: { kind: 'page', id: PAGE_CUSTOM, checkRecommended: true },
    });
    expect(existsSync(join(root, 'content', 'pages', `${PAGE_CUSTOM}.md`))).toBe(true);
    expect(gitCommitCount(root)).toBe(commitsBefore + 3);

    // 再次删除页面，测试 purge 缺少 permanent: true 被拒绝，传齐后成功单条清理且不增 Git 提交
    expect(
      (
        await api(server, 'POST', `/api/content/page/${PAGE_CUSTOM}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });

    const missingPermanent = (
      await api(server, 'POST', `/api/trash/pages/${PAGE_CUSTOM}/purge`, {
        body: { confirm: true },
      })
    ).json();
    expect(missingPermanent).toMatchObject({ ok: false, errorKind: 'usage' });

    const commitsBeforePurge = gitCommitCount(root);
    const purged = (
      await api(server, 'POST', `/api/trash/pages/${PAGE_CUSTOM}/purge`, {
        body: { confirm: true, permanent: true },
      })
    ).json();
    expect(purged).toMatchObject({
      ok: true,
      value: { kind: 'page', id: PAGE_CUSTOM, removedFile: true },
    });
    expect(existsSync(join(root, '.trash', 'content', 'pages', `${PAGE_CUSTOM}.md`))).toBe(false);
    expect(gitCommitCount(root)).toBe(commitsBeforePurge);
  }, 90_000);

  it('AI 会话锁激活时 POST /api/trash/:kind/:id/{restore,purge} 返回 HTTP 423', async () => {
    const started = await startServerOnV2Site('content-trash-423', { git: false });
    cleanups.push(async () => {
      await rm(join(started.root, '.lock'), { force: true }).catch(() => undefined);
      await stopServer(started.server, started.root);
    });
    const { server, root } = started;
    expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
      ok: true,
    });
    await seedContentEntities(root, false);

    expect(
      (
        await api(server, 'POST', `/api/content/page/${PAGE_CUSTOM}/delete`, {
          body: { confirm: true },
        })
      ).json(),
    ).toMatchObject({ ok: true });

    await writeSessionLock(root);
    const restoreLocked = await api(server, 'POST', `/api/trash/pages/${PAGE_CUSTOM}/restore`, {
      body: { confirm: true },
    });
    expect(restoreLocked.status).toBe(423);

    const purgeLocked = await api(server, 'POST', `/api/trash/pages/${PAGE_CUSTOM}/purge`, {
      body: { confirm: true, permanent: true },
    });
    expect(purgeLocked.status).toBe(423);
  });
});
