import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeFrontMatter, writeProjectV2 } from '../../../../packages/project-io/src/index.js';
import * as catalogMod from '../../../../apps/studio/src/server/catalog.js';
import { createStudioServer } from '../../../../apps/studio/src/server/index.js';
import { StudioService } from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import { FAMILY_ID, buildBlock, setupFamily } from '../../templates/block-helpers.js';
import { FIXED_NOW, freshDir, stopServer } from './helpers.js';

const PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV901';
const INSTANCE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DV902';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('official catalog cache & fast page content', () => {
  it('caches official catalog across concurrent/repeated calls and invalidates on family.json change', async () => {
    const family = await setupFamily({
      blocks: [{ build: buildBlock() }],
      family: (manifest) => {
        manifest.provenance.status = 'approved';
      },
    });
    const spy = vi.spyOn(catalogMod, 'readProductionCatalog');
    const hub = new EventHub();
    const service = new StudioService({
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [family.root],
      now: () => FIXED_NOW,
      newId: () => PAGE_ID,
      onFilesWritten: () => undefined,
      runner: new TaskRunner(hub),
    });

    try {
      const [first, second] = await Promise.all([
        service.productionCatalog(),
        service.productionCatalog(),
      ]);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);

      const third = await service.productionCatalog();
      expect(third.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);

      const familyFile = join(family.root, 'family.json');
      const bumped = new Date(Date.now() + 5_000);
      await utimes(familyFile, bumped, bumped);

      const fourth = await service.productionCatalog();
      expect(fourth.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      await family.cleanup();
    }
  });

  it('skips fallbackDigests when includeFallbackDigests=0 and preserves them by default', async () => {
    const family = await setupFamily({
      blocks: [{ build: buildBlock() }],
      family: (manifest) => {
        manifest.provenance.status = 'approved';
      },
    });
    const projectDir = await freshDir('fast-page-content');
    await writeProjectV2(projectDir, {
      schemaVersion: 2,
      site: {
        name: 'Fast Page Test',
        author: 'Tester',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN'],
        styleFamily: {
          id: FAMILY_ID,
          version: family.family.version,
          digest: family.family.digest,
        },
        favicon: null,
        footer: { 'zh-CN': 'Footer' },
        basePath: '',
      },
      settings: { params: { enabled: true } },
      navigation: [],
      addresses: { 'zh-CN': { [PAGE_ID]: 'index' } },
    });
    await mkdir(join(projectDir, 'content', 'pages'), { recursive: true });
    await writeFile(
      join(projectDir, 'content', 'pages', `${PAGE_ID}.md`),
      writeFrontMatter(
        {
          id: PAGE_ID,
          kind: 'home',
          title: '首页',
          intro: { 'zh-CN': '' },
          parentId: null,
          inNavigation: false,
          withdrawn: false,
          order: 0,
          layout: {
            mode: 'blocks',
            blocks: [
              {
                source: 'design',
                instanceId: INSTANCE_ID,
                blockId: 'fixture-block-1',
                blockVersion: '1.0.0',
                variantId: 'default',
                params: {},
                bindings: {},
              },
            ],
            chrome: { navigation: 'neutral', footer: 'neutral' },
          },
        },
        '',
      ),
    );

    const server = await createStudioServer({
      root: projectDir,
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [family.root],
      now: () => FIXED_NOW,
    });

    try {
      const openRes = await fetch(`${server.url}/api/open`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-psb-token': server.token },
        body: JSON.stringify({ root: projectDir }),
      });
      expect(openRes.status).toBe(200);

      const fastRes = await fetch(
        `${server.url}/api/content/page/${PAGE_ID}?includeFallbackDigests=0`,
        { headers: { 'x-psb-token': server.token } },
      );
      expect(fastRes.status).toBe(200);
      const fastJson = (await fastRes.json()) as {
        ok: boolean;
        value: { id: string; fallbackDigests?: unknown };
      };
      expect(fastJson.ok).toBe(true);
      expect(fastJson.value.id).toBe(PAGE_ID);
      expect(fastJson.value.fallbackDigests).toBeUndefined();

      const fullRes = await fetch(`${server.url}/api/content/page/${PAGE_ID}`, {
        headers: { 'x-psb-token': server.token },
      });
      expect(fullRes.status).toBe(200);
      const fullJson = (await fullRes.json()) as {
        ok: boolean;
        value: { id: string; fallbackDigests?: Record<string, Record<string, string>> };
      };
      expect(fullJson.ok).toBe(true);
      expect(fullJson.value.fallbackDigests).toBeDefined();
      expect(fullJson.value.fallbackDigests?.[INSTANCE_ID]).toBeDefined();
    } finally {
      await stopServer(server, projectDir);
      await family.cleanup();
    }
  });
});
