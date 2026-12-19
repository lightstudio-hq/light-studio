import { ProjectV2Schema, SiteManifestV2Schema } from '../../../packages/core-schema/src/index.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { main } from '../../../packages/skill-cli/src/main.js';
import { writeTextAtomic } from '../../../packages/project-io/src/index.js';
import { copyMinimalFixture, makeDeps, removeDir } from './helpers.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { readPageDocuments } from '../../../packages/project-io/src/index.js';
import {
  savePage,
  S5_INSTANCES,
  S5_PAGE,
  S5_WORK,
  syntheticFixture,
  buildFixture,
  upgradeDirToV2,
} from '../../support/block-build-fixture.js';

const created: string[] = [];
afterEach(async () => {
  for (const directory of created.splice(0)) await removeDir(directory);
});

async function migrated(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  created.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  return root;
}

describe('S5 real v2 build dispatch', () => {
  it('mounts real preview resources under the host route without changing source basePath', async () => {
    const root = await syntheticFixture('s6-preview-mount');
    created.push(root);
    const before = await readFile(join(root, 'project.json'), 'utf8');
    const { deps, out, err } = makeDeps(root, { previewBasePath: '/api/preview' });
    expect(
      await main(['build', '--root', root, '--preview', '--no-commit'], deps),
      out.join('') + err.join(''),
    ).toBe(0);
    const html = await readFile(join(root, 'dist/.preview/zh-CN/index.html'), 'utf8');
    expect(html).toContain('/api/preview/zh-CN/assets/');
    expect(html).toContain('/api/preview/en/index.html');
    expect(html).not.toContain('href="/photos/');
    expect(await readFile(join(root, 'project.json'), 'utf8')).toBe(before);
  });
  it('writes a v2 manifest and SSR through the real build command without using v1 templates', async () => {
    const root = await migrated('s5-real-build');
    const { deps, out, err } = makeDeps(root);
    const code = await main(['build', '--root', root, '--no-commit'], deps);
    expect(code, out.join('') + err.join('')).toBe(0);
    const manifest = SiteManifestV2Schema.parse(
      JSON.parse(await readFile(join(root, 'dist/zh-CN/site-manifest.json'), 'utf8')) as unknown,
    );
    expect(manifest).toMatchObject({
      schemaVersion: 2,
      renderContractVersion: 3,
      purpose: 'production',
    });
    expect(manifest).not.toHaveProperty('presetDigest');
    const html = await readFile(join(root, 'dist/zh-CN/index.html'), 'utf8');
    expect(html).toContain('<main');
    expect(html).not.toContain('tpl-canvas');
  });

  it('keeps previous legal output when a v2 design resource is missing', async () => {
    const root = await migrated('s5-resource-failure');
    const directory = join(root, 'dist/zh-CN');
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'index.html'), 'last valid bytes');
    const project = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
    );
    project.site.styleFamily = {
      id: 'swiss-editorial',
      version: '1.0.0',
      digest: 'f'.repeat(64),
    };
    const page = (await readPageDocuments(root)).find((item) => item.value.id === S5_PAGE);
    if (page?.kind !== 'v2') throw new Error('v2 required');
    await savePage(root, {
      ...page.value,
      layout: {
        ...page.value.layout,
        blocks: [
          {
            source: 'design',
            instanceId: S5_INSTANCES[0]!,
            blockId: 'missing',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: { content: { type: 'works', workIds: [S5_WORK] } },
          },
        ],
      },
    });
    await writeTextAtomic(join(root, 'project.json'), JSON.stringify(project));
    const { deps } = makeDeps(root);
    const code = await main(['build', '--root', root, '--no-commit'], deps);
    expect(code).not.toBe(0);
    expect(await readFile(join(directory, 'index.html'), 'utf8')).toBe('last valid bytes');
  });
  it('builds three isolated design instances, two locales and reordered bindings on disk', async () => {
    const root = await syntheticFixture('s5-three');
    created.push(root);
    await buildFixture(root);
    const manifest = SiteManifestV2Schema.parse(
      JSON.parse(await readFile(join(root, 'dist/zh-CN/site-manifest.json'), 'utf8')) as unknown,
    );
    expect(
      manifest.pages[0]!.blocks.map((block: { instanceId: string }) => block.instanceId),
    ).toEqual(S5_INSTANCES);
    for (const locale of ['zh-CN', 'en']) {
      const html = await readFile(join(root, 'dist', locale, 'index.html'), 'utf8');
      expect(html).toContain('i-' + S5_INSTANCES[0] + '--card');
      expect(html).toContain('i-' + S5_INSTANCES[1] + '--card');
      expect(html).toContain('/photos/' + locale + '/assets/');
      expect(html).not.toContain('originals');
    }
    const page = (await readPageDocuments(root)).find((item) => item.value.id === S5_PAGE);
    if (page?.kind !== 'v2') throw new Error('v2 required');
    await savePage(root, {
      ...page.value,
      layout: { ...page.value.layout, blocks: [...page.value.layout.blocks].reverse() },
    });
    await buildFixture(root);
    const html = await readFile(join(root, 'dist/zh-CN/index.html'), 'utf8');
    expect(html.indexOf('block-' + S5_INSTANCES[2])).toBeLessThan(
      html.indexOf('block-' + S5_INSTANCES[0]),
    );
    expect(
      manifest.resources.filter((resource: { kind: string }) => resource.kind === 'font'),
    ).toEqual([]);
    expect(manifest.pages[0]!.resources).toEqual(
      expect.arrayContaining(
        manifest.assets.flatMap((asset: { files: { path: string }[] }) =>
          asset.files.map((file) => file.path),
        ),
      ),
    );
  });
});
