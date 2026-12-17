import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createStudioServer } from '../../../../apps/studio/src/server/index.js';
import { sha256Hex } from '../../../../packages/media/src/index.js';
import { readFrontMatter, readProjectDocument } from '../../../../packages/project-io/src/index.js';
import { runCheck, runInit, systemDeps } from '../../../../packages/skill-cli/src/index.js';
import { FIXED_NOW, freshDir, stopServer } from './helpers.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const SWISS_FAMILY_ROOT = join(
  REPO_ROOT,
  'apps',
  'site-runtime',
  'style-families',
  'swiss-editorial',
);
const SOFT_FAMILY_ROOT = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal');
const RUNTIME_VENDORS_ROOT = join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors');
const SAMPLE_WEBP = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=', 'base64');

async function seedV2Site(root: string): Promise<{
  readonly workId: string;
  readonly collectionId: string;
}> {
  const deps = systemDeps({
    appVersion: '0.0.0-test',
    now: () => FIXED_NOW,
    productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
    runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
    stdout: () => {},
    stderr: () => {},
  });
  const res = await runInit(
    { cwd: root, deps, json: true },
    {
      global: { root, waitSeconds: 0, noCommit: true, quiet: true },
      init: {
        name: 'Style Swap Test Site',
        author: 'Lin',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN', 'en'],
        preset: 'editorial',
        siteTemplate: 'swiss-editorial-portfolio',
      },
    },
  );
  if (res.kind !== 'none') {
    throw new Error(`init failed: ${JSON.stringify(res.failure)}`);
  }

  const assetSha = sha256Hex(SAMPLE_WEBP);
  const assetId = '01JSWAPTST00000000000AS001';
  const workId = '01JSWAPTST00000000000WK001';
  const collectionId = '01JSWAPTST00000000000CT001';

  await mkdir(join(root, 'assets', 'originals'), { recursive: true });
  await writeFile(join(root, 'assets', 'originals', 'sample.webp'), SAMPLE_WEBP);
  await mkdir(join(root, 'assets', 'public', assetSha), { recursive: true });
  await writeFile(join(root, 'assets', 'public', assetSha, '960.webp'), SAMPLE_WEBP);

  await writeFile(
    join(root, 'content', 'assets.json'),
    JSON.stringify(
      [
        {
          id: assetId,
          originalPath: 'assets/originals/sample.webp',
          mime: 'image/webp',
          bytes: SAMPLE_WEBP.byteLength,
          width: 1200,
          height: 800,
          sha256: assetSha,
          title: 'Sample',
          importedAt: '2026-12-16T00:00:00.000Z',
          text: { 'zh-CN': '样片' },
          exif: null,
          params: [],
        },
      ],
      null,
      2,
    ),
    'utf8',
  );

  await writeFile(
    join(root, 'content', 'works', `${workId}.md`),
    [
      '---',
      `id: ${workId}`,
      'kind: single',
      `assetId: ${assetId}`,
      'title: 用户保留作品',
      'text:',
      '  zh-CN: 不丢失作品内容',
      'customFields: []',
      'createdAt: 2026-12-16T00:00:00.000Z',
      'withdrawn: false',
      '---',
      '',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    join(root, 'content', 'collections.json'),
    JSON.stringify(
      [
        {
          id: collectionId,
          parentId: null,
          name: '保留摄影集',
          order: 0,
          workIds: [workId],
          withdrawn: false,
        },
      ],
      null,
      2,
    ),
    'utf8',
  );

  const projectDoc = await readProjectDocument(root);
  if (projectDoc.ok && projectDoc.value.kind === 'v2') {
    const updatedProject = {
      ...projectDoc.value.value,
      addresses: {
        'zh-CN': { ...(projectDoc.value.value.addresses['zh-CN'] ?? {}), [workId]: 'works/user-1' },
        en: { ...(projectDoc.value.value.addresses['en'] ?? {}), [workId]: 'works/user-1' },
      },
    };
    await writeFile(join(root, 'project.json'), JSON.stringify(updatedProject, null, 2), 'utf8');
  }

  return { workId, collectionId };
}

describe('Studio F1 3-tier progressive style swap & restore API', () => {
  it('rejects v1 projects with zero disk writes and keeps POST /api/save styleFamily read-only', async () => {
    const v1Dir = await freshDir('style-swap-v1');
    const v1Project = {
      schemaVersion: 1,
      site: {
        name: 'Legacy Site',
        author: 'Old',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN'],
        preset: 'default',
        favicon: null,
        footer: { 'zh-CN': 'Footer' },
        basePath: '',
      },
      settings: { params: { enabled: true } },
      navigation: [],
      addresses: { 'zh-CN': {} },
    };
    const rawV1 = JSON.stringify(v1Project, null, 2);
    await writeFile(join(v1Dir, 'project.json'), rawV1, 'utf8');

    const server = await createStudioServer({
      root: v1Dir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: v1Dir }),
      });

      const swapRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ mode: 'theme-only', theme: { palette: 'darkroom' } }),
      });
      expect(swapRes.status).toBe(200);
      const swapBody = (await swapRes.json()) as {
        ok: boolean;
        errorKind: string;
        precondition?: { reason: string };
      };
      expect(swapBody.ok).toBe(false);
      expect(swapBody.errorKind).toBe('precondition');
      expect(swapBody.precondition?.reason).toBe('invalid-state');
      expect(existsSync(join(v1Dir, '.studio', 'last-style-swap.json'))).toBe(false);
      expect(await readFile(join(v1Dir, 'project.json'), 'utf8')).toBe(rawV1);
    } finally {
      await stopServer(server, v1Dir);
    }
  });

  it('supports theme-only, remap-blocks (preserving bindings & falling back safely), and byte-for-byte restore', async () => {
    const projectDir = await freshDir('style-swap-remap');
    const { workId } = await seedV2Site(projectDir);
    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: projectDir }),
      });

      // Inject a real user work binding into the home page first
      const pagesDir = join(projectDir, 'content', 'pages');
      const pageFiles = (await readdir(pagesDir)).sort();
      let homeFile = '';
      for (const file of pageFiles) {
        const text = await readFile(join(pagesDir, file), 'utf8');
        const fm = readFrontMatter(text) as {
          id: string;
          kind: string;
          layout: { blocks: Array<{ blockId: string; bindings: Record<string, unknown> }> };
        };
        if (fm.kind === 'home') {
          homeFile = file;
          fm.layout.blocks[0]!.bindings['featured'] = {
            type: 'works',
            workIds: [workId],
          };
          const saveRes = await fetch(`${server.url}/api/save`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
            body: JSON.stringify({
              kind: 'page',
              id: fm.id,
              patch: { layout: fm.layout },
            }),
          });
          const saveJson = (await saveRes.json()) as { ok: boolean };
          expect(saveJson).toEqual(expect.objectContaining({ ok: true }));
        }
      }

      // POST /api/save still guards site.styleFamily as readonly
      const guardRes = await fetch(`${server.url}/api/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({
          kind: 'project',
          id: 'project',
          patch: {
            site: {
              styleFamily: { id: 'soft-minimal', version: '1.0.0', digest: '0'.repeat(64) },
            },
          },
        }),
      });
      const guardBody = (await guardRes.json()) as { ok: boolean; errorKind: string };
      expect(guardBody.ok).toBe(false);
      expect(guardBody.errorKind).toBe('precondition');

      // 1) Tier 1: theme-only
      const themeRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({
          mode: 'theme-only',
          theme: { palette: 'darkroom', buttonKit: 'liquid-glass' },
        }),
      });
      const themeBody = (await themeRes.json()) as {
        ok: boolean;
        value: { mode: string; theme: { palette: string; buttonKit: string } };
      };
      expect(themeBody.ok).toBe(true);
      expect(themeBody.value.mode).toBe('theme-only');
      expect(themeBody.value.theme.palette).toBe('darkroom');
      expect(themeBody.value.theme.buttonKit).toBe('liquid-glass');

      // Snapshot summary is now available
      const snapRes = await fetch(`${server.url}/api/site/style-swap/snapshot`, {
        headers: { 'x-psb-token': server.token },
      });
      const snapBody = (await snapRes.json()) as {
        ok: boolean;
        value: { available: boolean; mode: string; toFamilyId: string | null };
      };
      expect(snapBody.ok).toBe(true);
      expect(snapBody.value.available).toBe(true);
      expect(snapBody.value.mode).toBe('theme-only');

      const preRemapProjectRaw = await readFile(join(projectDir, 'project.json'), 'utf8');
      const preRemapHomeRaw = await readFile(join(pagesDir, homeFile), 'utf8');

      // 2) Tier 2: remap-blocks from swiss-editorial -> soft-minimal
      const remapRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({
          mode: 'remap-blocks',
          targetFamilyId: 'soft-minimal',
          theme: { palette: 'paper', buttonKit: 'editorial-pill' },
        }),
      });
      const remapBody = (await remapRes.json()) as {
        ok: boolean;
        value: {
          mode: string;
          fromFamilyId: string;
          toFamilyId: string;
          remappedCount: number;
          keptCount: number;
          updatedPageIds: string[];
        };
      };
      expect(remapBody.ok).toBe(true);
      expect(remapBody.value.fromFamilyId).toBe('swiss-editorial');
      expect(remapBody.value.toFamilyId).toBe('soft-minimal');
      expect(remapBody.value.remappedCount).toBeGreaterThan(0);

      // User's workId binding was preserved in the remapped home page block!
      const remappedHomeText = await readFile(join(pagesDir, homeFile), 'utf8');
      expect(remappedHomeText).toContain(workId);
      expect(remappedHomeText).toContain('soft-minimal');

      // Restore requires confirm: true
      const badRestore = await fetch(`${server.url}/api/site/style-swap/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ confirm: false }),
      });
      expect(((await badRestore.json()) as { ok: boolean; errorKind: string }).errorKind).toBe(
        'usage',
      );

      // Byte-for-byte restore back to pre-remap state
      const restoreRes = await fetch(`${server.url}/api/site/style-swap/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ confirm: true }),
      });
      const restoreBody = (await restoreRes.json()) as {
        ok: boolean;
        value: { mode: string; restoredPageCount: number };
      };
      expect(restoreBody.ok).toBe(true);
      expect(restoreBody.value.mode).toBe('remap-blocks');
      expect(await readFile(join(projectDir, 'project.json'), 'utf8')).toBe(preRemapProjectRaw);
      expect(await readFile(join(pagesDir, homeFile), 'utf8')).toBe(preRemapHomeRaw);

      // Snapshot is cleared after restore
      const afterSnap = (await (
        await fetch(`${server.url}/api/site/style-swap/snapshot`, {
          headers: { 'x-psb-token': server.token },
        })
      ).json()) as { ok: boolean; value: { available: boolean } };
      expect(afterSnap.value.available).toBe(false);
    } finally {
      await stopServer(server, projectDir);
    }
  });

  it('supports Tier 3 rebuild-starter safely archiving old pages, preserving works/collections, passing psb check, and restoring cleanly', async () => {
    const projectDir = await freshDir('style-swap-rebuild');
    const { workId, collectionId } = await seedV2Site(projectDir);
    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: projectDir }),
      });

      const preProjectRaw = await readFile(join(projectDir, 'project.json'), 'utf8');
      const preCollectionsRaw = await readFile(
        join(projectDir, 'content', 'collections.json'),
        'utf8',
      );
      const prePageFiles = (await readdir(join(projectDir, 'content', 'pages'))).sort();

      // Rejects 'blank'
      const blankRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ mode: 'rebuild-starter', starterTemplateId: 'blank' }),
      });
      expect(((await blankRes.json()) as { ok: boolean; errorKind: string }).errorKind).toBe(
        'usage',
      );

      // Rebuild with soft-minimal-gallery
      const rebuildRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({
          mode: 'rebuild-starter',
          starterTemplateId: 'soft-minimal-gallery',
        }),
      });
      const rebuildBody = (await rebuildRes.json()) as {
        ok: boolean;
        value: {
          mode: string;
          starterTemplateId: string;
          toFamilyId: string;
          createdPageIds: string[];
          archivedPageIds: string[];
        };
      };
      expect(rebuildBody.ok).toBe(true);
      expect(rebuildBody.value.mode).toBe('rebuild-starter');
      expect(rebuildBody.value.starterTemplateId).toBe('soft-minimal-gallery');
      expect(rebuildBody.value.toFamilyId).toBe('soft-minimal');
      expect(rebuildBody.value.archivedPageIds).toHaveLength(prePageFiles.length);
      expect(rebuildBody.value.createdPageIds.length).toBeGreaterThanOrEqual(4);

      // Existing collections.json and works were preserved untouched
      expect(await readFile(join(projectDir, 'content', 'collections.json'), 'utf8')).toBe(
        preCollectionsRaw,
      );
      expect(existsSync(join(projectDir, 'content', 'works', `${workId}.md`))).toBe(true);

      // New starter pages bound the user's collection/work
      const newPagesText = await Promise.all(
        rebuildBody.value.createdPageIds.map((id) =>
          readFile(join(projectDir, 'content', 'pages', `${id}.md`), 'utf8'),
        ),
      );
      expect(newPagesText.some((text) => text.includes(collectionId))).toBe(true);

      // Archived pages are withdrawn, not in navigation, and none remain kind:'home' or 'detail-preset'
      for (const archivedId of rebuildBody.value.archivedPageIds) {
        const fm = readFrontMatter(
          await readFile(join(projectDir, 'content', 'pages', `${archivedId}.md`), 'utf8'),
        ) as { withdrawn: boolean; inNavigation: boolean; kind: string };
        expect(fm.withdrawn).toBe(true);
        expect(fm.inNavigation).toBe(false);
        expect(fm.kind).not.toBe('home');
        expect(fm.kind).not.toBe('detail-preset');
      }

      // Project passes `runCheck` cleanly with zero address/detail-preset errors!
      const deps = systemDeps({
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
        runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
        stdout: () => {},
        stderr: () => {},
      });
      const checkOutcome = await runCheck(
        { cwd: projectDir, deps, json: true },
        {
          global: { root: projectDir, waitSeconds: 0, noCommit: true, quiet: true },
          check: { levels: ['save', 'relation', 'source'], only: [], assertWritable: false },
        },
      );
      expect(checkOutcome.kind).toBe('none');

      // Restore rolls back created pages and restores exact pre-rebuild files
      const restoreRes = await fetch(`${server.url}/api/site/style-swap/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ confirm: true }),
      });
      expect(((await restoreRes.json()) as { ok: boolean }).ok).toBe(true);

      const postRestorePages = (await readdir(join(projectDir, 'content', 'pages'))).sort();
      expect(postRestorePages).toEqual(prePageFiles);
      expect(await readFile(join(projectDir, 'project.json'), 'utf8')).toBe(preProjectRaw);
    } finally {
      await stopServer(server, projectDir);
    }
  });

  it('supports Tier 2 remap-blocks on a freshly initialized v2 starter site with 0 works', async () => {
    const projectDir = await freshDir('style-swap-zero-works');
    const deps = systemDeps({
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      stdout: () => {},
      stderr: () => {},
    });
    const initRes = await runInit(
      { cwd: projectDir, deps, json: true },
      {
        global: { root: projectDir, waitSeconds: 0, noCommit: true, quiet: true },
        init: {
          name: 'Empty Works Starter Site',
          author: 'Lin',
          sourceLocale: 'zh-CN',
          locales: ['zh-CN', 'en'],
          preset: 'editorial',
          siteTemplate: 'swiss-editorial-portfolio',
        },
      },
    );
    if (initRes.kind !== 'none') {
      throw new Error(`init failed: ${JSON.stringify(initRes.failure)}`);
    }

    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: projectDir }),
      });

      const preProjectRaw = await readFile(join(projectDir, 'project.json'), 'utf8');
      const pagesDir = join(projectDir, 'content', 'pages');

      const remapRes = await fetch(`${server.url}/api/site/style-swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({
          mode: 'remap-blocks',
          targetFamilyId: 'soft-minimal',
        }),
      });
      const remapBody = (await remapRes.json()) as {
        ok: boolean;
        value: {
          mode: string;
          fromFamilyId: string;
          toFamilyId: string;
          remappedCount: number;
          updatedPageIds: string[];
        };
      };
      expect(remapBody.ok).toBe(true);
      expect(remapBody.value.mode).toBe('remap-blocks');
      expect(remapBody.value.fromFamilyId).toBe('swiss-editorial');
      expect(remapBody.value.toFamilyId).toBe('soft-minimal');
      expect(remapBody.value.remappedCount).toBeGreaterThan(0);
      expect(remapBody.value.updatedPageIds.length).toBeGreaterThan(0);

      // Detail-preset page should now reference soft-minimal sm-detail-08 cleanly
      const pageFiles = (await readdir(pagesDir)).sort();
      let detailPresetText = '';
      for (const file of pageFiles) {
        const text = await readFile(join(pagesDir, file), 'utf8');
        const fm = readFrontMatter(text) as { kind: string };
        if (fm.kind === 'detail-preset') {
          detailPresetText = text;
          break;
        }
      }
      expect(detailPresetText).toContain('sm-detail-08');
      expect(detailPresetText).toContain('soft-minimal');

      const checkOutcome = await runCheck(
        { cwd: projectDir, deps, json: true },
        {
          global: { root: projectDir, waitSeconds: 0, noCommit: true, quiet: true },
          check: { levels: ['save', 'relation', 'source'], only: [], assertWritable: false },
        },
      );
      expect(checkOutcome.kind).toBe('none');

      const restoreRes = await fetch(`${server.url}/api/site/style-swap/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ confirm: true }),
      });
      expect(((await restoreRes.json()) as { ok: boolean }).ok).toBe(true);
      expect(await readFile(join(projectDir, 'project.json'), 'utf8')).toBe(preProjectRaw);
    } finally {
      await stopServer(server, projectDir);
    }
  });
});
