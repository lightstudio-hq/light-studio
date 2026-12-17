import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createStudioServer } from '../../../../apps/studio/src/server/index.js';
import { sha256Hex } from '../../../../packages/media/src/index.js';
import { runInit, systemDeps } from '../../../../packages/skill-cli/src/index.js';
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

async function seedV2ProjectWithPhoto(root: string): Promise<{
  readonly assetId: string;
  readonly workId: string;
  readonly sha12: string;
}> {
  const deps = systemDeps({
    appVersion: '0.0.0-test',
    now: () => FIXED_NOW,
    productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
    runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
    stdout: () => {},
    stderr: () => {},
  });
  const initRes = await runInit(
    { cwd: root, deps, json: true },
    {
      global: { root, waitSeconds: 0, noCommit: true, quiet: true },
      init: {
        name: 'My Real Photo Studio',
        author: 'Photographer Lin',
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

  const assetSha = sha256Hex(SAMPLE_WEBP);
  const sha12 = assetSha.slice(0, 12);
  const assetId = '01JTEST00000000000000AS001';
  const workId = '01JTEST00000000000000WK001';
  const collectionId = '01JTEST00000000000000CT001';

  await mkdir(join(root, 'assets', 'originals'), { recursive: true });
  await writeFile(join(root, 'assets', 'originals', 'real-photo.webp'), SAMPLE_WEBP);
  await mkdir(join(root, 'assets', 'public', assetSha), { recursive: true });
  await writeFile(join(root, 'assets', 'public', assetSha, '960.webp'), SAMPLE_WEBP);

  await writeFile(
    join(root, 'content', 'assets.json'),
    JSON.stringify(
      [
        {
          id: assetId,
          originalPath: 'assets/originals/real-photo.webp',
          mime: 'image/webp',
          bytes: SAMPLE_WEBP.byteLength,
          width: 1200,
          height: 800,
          sha256: assetSha,
          title: 'Real Studio Frame',
          importedAt: '2026-12-16T00:00:00.000Z',
          text: { 'zh-CN': '实拍图注', en: 'Real caption' },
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
      'title: 北境微光实拍作品',
      'text:',
      '  zh-CN: 用户真实作品说明',
      '  en: Real user work story',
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
          name: '真实作品合集',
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

  return { assetId, workId, sha12 };
}

describe('Studio F1 unified live preview routes & /api/site-templates', () => {
  it('GET /api/site-templates returns all 5 official starter recipes without an open project', async () => {
    const projectDir = await freshDir('site-templates-unopened');
    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      const res = await fetch(`${server.url}/api/site-templates`, {
        headers: { 'x-psb-token': server.token },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        value: {
          templates: Array<{
            id: string;
            category: string;
            styleFamilyId: string;
            defaultTheme: { palette?: string };
            pageCount: number;
            pages: Array<{ kind: string; title: string; blockIds: string[] }>;
          }>;
        };
      };
      expect(body.ok).toBe(true);
      expect(body.value.templates).toHaveLength(5);
      expect(body.value.templates.map((t) => t.id)).toEqual([
        'swiss-editorial-portfolio',
        'soft-minimal-gallery',
        'darkroom-narrative',
        'swiss-exhibition-chronicle',
        'soft-minimal-monograph',
      ]);
      const darkroom = body.value.templates.find((t) => t.id === 'darkroom-narrative');
      expect(darkroom?.styleFamilyId).toBe('swiss-editorial');
      expect(darkroom?.defaultTheme.palette).toBe('darkroom');
      expect(darkroom?.pageCount).toBeGreaterThanOrEqual(4);
      expect(darkroom?.pages.some((p) => p.kind === 'home' && p.blockIds.length > 0)).toBe(true);
    } finally {
      await stopServer(server, projectDir);
    }
  });

  it('supports ?source=sample|site on block preview, rejects invalid ?source, and falls back gracefully on empty site', async () => {
    const serverDir = await freshDir('block-preview-source-srv');
    const siteDir = await freshDir('block-preview-source-site');
    const server = await createStudioServer({
      root: serverDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [SWISS_FAMILY_ROOT, SOFT_FAMILY_ROOT],
      runtimeVendorRoots: [RUNTIME_VENDORS_ROOT],
      now: () => FIXED_NOW,
    });

    try {
      // Invalid ?source -> 400 usage
      const badSource = await fetch(
        `${server.url}/api/blocks/preview/swiss-editorial/hero-scroll-aperture/1.0.0?source=remote`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(badSource.status).toBe(400);
      const badBody = (await badSource.json()) as { ok: boolean; errorKind: string };
      expect(badBody.ok).toBe(false);
      expect(badBody.errorKind).toBe('usage');

      // ?source=site when no project opened -> graceful fallback to sample pack
      const unopenedSiteRes = await fetch(
        `${server.url}/api/blocks/preview/swiss-editorial/hero-scroll-aperture/1.0.0?source=site&locale=zh-CN`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(unopenedSiteRes.status).toBe(200);
      const unopenedHtml = await unopenedSiteRes.text();
      expect(unopenedHtml).not.toContain('unsafe-inline');
      expect(unopenedHtml).toContain('<section');

      // Open project with real photo/work -> ?source=site uses real photo & site name
      const { sha12 } = await seedV2ProjectWithPhoto(siteDir);
      const openRes = await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: siteDir }),
      });
      expect(openRes.status).toBe(200);

      const siteRes = await fetch(
        `${server.url}/api/blocks/preview/swiss-editorial/hero-scroll-aperture/1.0.0?source=site&locale=zh-CN`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(siteRes.status).toBe(200);
      const siteHtml = await siteRes.text();
      expect(siteHtml).not.toContain('unsafe-inline');
      expect(siteHtml).toContain('My Real Photo Studio');
      expect(siteHtml).toContain(`${sha12}-960.webp`);

      // Registered asset can be fetched from /api/blocks/preview-asset/
      const assetRes = await fetch(`${server.url}/api/blocks/preview-asset/${sha12}-960.webp`, {
        headers: { 'x-psb-token': server.token },
      });
      expect(assetRes.status).toBe(200);
      expect(Buffer.from(await assetRes.arrayBuffer())).toEqual(SAMPLE_WEBP);
    } finally {
      await stopServer(server, serverDir);
      await stopServer(
        { close: async () => {}, url: '', token: '' } as unknown as Awaited<
          ReturnType<typeof createStudioServer>
        >,
        siteDir,
      );
    }
  });

  it('renders official composition previews and starter template home previews with strict zero-unsafe-inline CSP', async () => {
    const projectDir = await freshDir('composition-starter-preview');
    const { sha12 } = await seedV2ProjectWithPhoto(projectDir);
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

      // Official composition preview (swiss-editorial / 01JH8SE0000000000000000A03)
      const compRes = await fetch(
        `${server.url}/api/blocks/preview-composition/swiss-editorial/01JH8SE0000000000000000A03?tone=light&locale=en&source=sample`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(compRes.status).toBe(200);
      expect(compRes.headers.get('cache-control')).toBe('no-store');
      const compHtml = await compRes.text();
      expect(compHtml).not.toContain('unsafe-inline');
      expect(compHtml).toContain('se-mono-chronicle');
      expect(compHtml).toContain('se-about-hub');
      expect(compHtml.match(/<section\b[^>]*data-block-instance=/gu)).toHaveLength(2);

      // Unknown composition -> 404
      const missingComp = await fetch(
        `${server.url}/api/blocks/preview-composition/swiss-editorial/01JH8SE0000000000000000Z99`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(missingComp.status).toBe(404);

      // Starter template preview (sample & site, respecting optional ?tone=)
      const starterRes = await fetch(
        `${server.url}/api/blocks/preview-starter/soft-minimal-gallery?tone=dark&locale=zh-CN&source=site`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(starterRes.status).toBe(200);
      expect(starterRes.headers.get('cache-control')).toBe('no-store');
      const starterHtml = await starterRes.text();
      expect(starterHtml).not.toContain('unsafe-inline');
      expect(starterHtml).toContain('data-psb-light="false"');
      expect(starterHtml).toContain('My Real Photo Studio');
      expect(starterHtml).toContain(`${sha12}-960.webp`);

      // Light tone override sets data-psb-light="true" even on darkroom-narrative
      const lightStarterRes = await fetch(
        `${server.url}/api/blocks/preview-starter/darkroom-narrative?tone=light&locale=en&source=sample`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(lightStarterRes.status).toBe(200);
      expect(await lightStarterRes.text()).toContain('data-psb-light="true"');

      // Unknown / invalid starter -> 404 or bad query -> 400
      const unknownStarter = await fetch(
        `${server.url}/api/blocks/preview-starter/non-existent-starter`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(unknownStarter.status).toBe(404);

      const badStarterSource = await fetch(
        `${server.url}/api/blocks/preview-starter/darkroom-narrative?source=bad`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(badStarterSource.status).toBe(400);
    } finally {
      await stopServer(server, projectDir);
    }
  });
});
