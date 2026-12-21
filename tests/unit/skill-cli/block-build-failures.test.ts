import { ProjectV2Schema } from '../../../packages/core-schema/src/index.js';
import { readFile, readdir, writeFile, unlink, mkdir } from 'node:fs/promises';
import type * as FileSystem from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBlockSource } from '../../../packages/skill-cli/src/block-source.js';
import {
  planBlockLocale,
  loadBlockHistory,
} from '../../../packages/skill-cli/src/commands/block-build.js';
import { writeLocale } from '../../../packages/skill-cli/src/commands/build-shared.js';
import { sha256Hex } from '../../../packages/media/src/index.js';
import { blockSnapshotDigest } from '../../../packages/compose/src/index.js';
import { makeDeps, removeDir } from './helpers.js';
import { syntheticFixture, buildFixture, S5_WORK } from '../../support/block-build-fixture.js';

const faults = vi.hoisted(() => ({ rename: 'none' }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FileSystem>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const from = String(args[0]).replaceAll('\\', '/');
      const to = String(args[1]).replaceAll('\\', '/');
      if (
        (faults.rename === 'first' && to.includes('/.trash/')) ||
        (faults.rename === 'second' && from.includes('/.staging/'))
      )
        throw Object.assign(new Error('injected promotion failure'), { code: 'ENOSPC' });
      return actual.rename(...args);
    },
  };
});
const created: string[] = [];
afterEach(async () => {
  faults.rename = 'none';
  for (const path of created.splice(0)) await removeDir(path);
});
async function tree(path: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory())
      for (const [key, value] of Object.entries(await tree(join(path, entry.name))))
        result[entry.name + '/' + key] = value;
    else result[entry.name] = sha256Hex(await readFile(join(path, entry.name)));
  }
  return result;
}
describe('S5 v2 real write failure protection', () => {
  it.each([
    'snapshot',
    'missing',
    'digest',
    'output-digest',
    'output-missing',
    'page-digest',
    'content-snapshot',
    'template-snapshot',
    'trash-snapshot',
    'manifest-snapshot',
    'review-promotion',
    'first',
    'second',
  ])('preserves every old dist byte for %s', async (fault) => {
    const root = await syntheticFixture('s5-failure-' + fault);
    created.push(root);
    await buildFixture(root);
    const before = await tree(join(root, 'dist/zh-CN'));
    const loaded = await loadBlockSource(root, { toolVersion: '0.0.0-test' });
    if (!loaded.ok) throw new Error('load failed');
    const expected = blockSnapshotDigest(loaded.snapshot, sha256Hex);
    const history = JSON.stringify(await loadBlockHistory(root));
    const manifest = await readFile(join(root, 'dist/zh-CN/site-manifest.json'), 'utf8');
    const { deps } = makeDeps(root);
    const ctx = { cwd: root, deps, json: true };
    const planned = planBlockLocale(ctx, {
      snapshot: loaded.snapshot,
      bundles: loaded.bundles,
      locale: 'zh-CN',
      buildId: '01JD8Q2W3X4Y5Z6A7B8C9D0F09',
      purpose: 'production',
      verifySourceSnapshot: async () => {
        const current = await loadBlockSource(root, { toolVersion: '0.0.0-test' });
        return (
          current.ok &&
          current.diagnostics.length === 0 &&
          expected === blockSnapshotDigest(current.snapshot, sha256Hex) &&
          JSON.stringify(await loadBlockHistory(root)) === history &&
          (await readFile(join(root, 'dist/zh-CN/site-manifest.json'), 'utf8')) === manifest
        );
      },
    });
    if (!planned.ok) throw new Error(JSON.stringify(planned));
    if (fault === 'snapshot') {
      const project = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      project.site.name = 'drift';
      await writeFile(join(root, 'project.json'), JSON.stringify(project));
    }
    if (fault === 'missing' || fault === 'digest') {
      const file = Object.values(loaded.snapshot.assetFiles ?? {}).flat()[0];
      if (!file) throw new Error('image missing');
      if (fault === 'missing') await unlink(join(root, file.path));
      else await writeFile(join(root, file.path), 'corrupt bytes');
    }
    if (fault === 'content-snapshot') {
      const path = join(root, 'content/works', S5_WORK + '.md');
      await writeFile(path, (await readFile(path, 'utf8')).replace('第一张照片', 'changed title'));
    }
    if (fault === 'template-snapshot')
      await writeFile(
        join(
          root,
          'templates/style-families/demo-family/1.0.0/blocks/s5-synthetic/1.0.0/style.css',
        ),
        '.corrupt{}',
      );
    if (fault === 'trash-snapshot') {
      await mkdir(join(root, '.trash'), { recursive: true });
      await writeFile(
        join(root, '.trash/manifest.json'),
        JSON.stringify([{ kind: 'page', id: '01JD8Q2W3X4Y5Z6A7B8C9D0F30', title: 'deleted' }]),
      );
    }
    if (fault === 'manifest-snapshot')
      await writeFile(join(root, 'dist/zh-CN/site-manifest.json'), manifest + ' ');
    if (fault === 'first' || fault === 'second') faults.rename = fault;
    let plan =
      fault === 'output-digest'
        ? {
            ...planned.value,
            outputFiles: (planned.value.outputFiles ?? []).map((file, index) =>
              index === 0 ? { ...file, bytes: new TextEncoder().encode('corrupt') } : file,
            ),
          }
        : planned.value;
    if (fault === 'output-missing') plan = { ...plan, outputFiles: [] };
    if (fault === 'page-digest')
      plan = {
        ...plan,
        rendered: plan.rendered.map((page, index) =>
          index === 0 ? { ...page, html: 'corrupt html' } : page,
        ),
      };
    if (fault === 'review-promotion')
      plan = { ...plan, manifest: { ...plan.manifest, purpose: 'review' } };
    const written = await writeLocale(ctx, {
      root,
      distRoot: join(root, 'dist'),
      stamp: 's5-failure',
      plan,
      assetFiles: loaded.snapshot.assetFiles ?? {},
      preview: false,
      quiet: true,
    });
    expect(written.ok).toBe(false);
    if ((fault === 'snapshot' || fault.endsWith('-snapshot')) && !written.ok)
      expect(written.failure.diagnostics?.map((item) => item.code)).toContain('build.stale');
    if (fault === 'manifest-snapshot')
      before['site-manifest.json'] = sha256Hex(new TextEncoder().encode(manifest + ' '));
    expect(await tree(join(root, 'dist/zh-CN'))).toEqual(before);
  });

  it('loadBlockHistory 过滤 restored=true 的作品与页面记录，仅保留仍在回收区的条目（ADR-0121）', async () => {
    const root = await syntheticFixture('s5-trash-restored');
    created.push(root);
    await mkdir(join(root, '.trash'), { recursive: true });
    await writeFile(
      join(root, '.trash', 'manifest.json'),
      JSON.stringify([
        {
          kind: 'page',
          id: '01JD8Q2W3X4Y5Z6A7B8C9D0F31',
          title: '已恢复页',
          restored: true,
          restoredAt: '2026-12-21T08:00:00.000Z',
          references: { collectionIds: [] },
        },
        {
          kind: 'page',
          id: '01JD8Q2W3X4Y5Z6A7B8C9D0F32',
          title: '仍在回收页',
          references: { collectionIds: [] },
        },
        {
          kind: 'work',
          id: '01JD8Q2W3X4Y5Z6A7B8C9D0F33',
          title: '已恢复作品',
          restored: true,
          restoredAt: '2026-12-21T08:01:00.000Z',
          references: { collectionIds: ['01JD8Q2W3X4Y5Z6A7B8C9D0F40'] },
        },
        {
          kind: 'work',
          id: '01JD8Q2W3X4Y5Z6A7B8C9D0F34',
          title: '仍在回收作品',
          references: { collectionIds: ['01JD8Q2W3X4Y5Z6A7B8C9D0F41'] },
        },
      ]),
      'utf8',
    );
    const history = await loadBlockHistory(root);
    expect(history.deletedPages).toEqual([
      { id: '01JD8Q2W3X4Y5Z6A7B8C9D0F32', title: '仍在回收页' },
    ]);
    expect(history.deletedWorks.map((item) => item.id)).toEqual(['01JD8Q2W3X4Y5Z6A7B8C9D0F34']);
  });
});
