import { mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as catalogMod from '../../../../apps/studio/src/server/catalog.js';
import { computeFamilyRootsFingerprint } from '../../../../apps/studio/src/server/catalog.js';
import { StudioService } from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import { buildBlock, setupFamily } from '../../templates/block-helpers.js';
import { FIXED_NOW, freshDir } from './helpers.js';

const PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DF101';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('computeFamilyRootsFingerprint deep refresh', () => {
  it('changes fingerprint and reloads official catalog when a deeply nested file inside blocks/ changes', async () => {
    const family = await setupFamily({
      blocks: [{ build: buildBlock() }],
      family: (manifest) => {
        manifest.provenance.status = 'approved';
      },
    });
    const spy = vi.spyOn(catalogMod, 'readProductionCatalog');
    const service = new StudioService({
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [family.root],
      now: () => FIXED_NOW,
      newId: () => PAGE_ID,
      onFilesWritten: () => undefined,
      runner: new TaskRunner(new EventHub()),
    });

    try {
      const initialFp = await computeFamilyRootsFingerprint([family.root]);
      const first = await service.productionCatalog();
      expect(first.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);

      // Re-reading without filesystem edits must reuse cached catalog and keep identical fingerprint.
      const repeatFp = await computeFamilyRootsFingerprint([family.root]);
      expect(repeatFp).toBe(initialFp);
      const second = await service.productionCatalog();
      expect(second.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);

      // Modify a deeply nested asset inside blocks/<blockId>/<version>/variants/...
      const nestedDir = join(
        family.root,
        'blocks',
        'fixture-block-1',
        '1.0.0',
        'variants',
        'editorial',
      );
      await mkdir(nestedDir, { recursive: true });
      const nestedStylePath = join(nestedDir, 'style.css');
      await writeFile(nestedStylePath, '.hero { color: #111; }\n', 'utf8');

      const afterAddFp = await computeFamilyRootsFingerprint([family.root]);
      expect(afterAddFp).not.toBe(initialFp);

      const third = await service.productionCatalog();
      expect(third.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(2);

      // Edit the deeply nested file in place (content size + mtime change).
      await writeFile(nestedStylePath, '.hero { color: #222; letter-spacing: 0.04em; }\n', 'utf8');
      const bumped = new Date(Date.now() + 5_000);
      await utimes(nestedStylePath, bumped, bumped);

      const afterEditFp = await computeFamilyRootsFingerprint([family.root]);
      expect(afterEditFp).not.toBe(afterAddFp);

      const fourth = await service.productionCatalog();
      expect(fourth.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      await family.cleanup();
    }
  });

  it('changes fingerprint and reloads official catalog when files inside compositions/ are added, modified, or removed', async () => {
    const family = await setupFamily({
      blocks: [{ build: buildBlock() }],
      family: (manifest) => {
        manifest.provenance.status = 'approved';
      },
    });
    const spy = vi.spyOn(catalogMod, 'readProductionCatalog');
    const service = new StudioService({
      appVersion: '0.0.0-test',
      productionStyleFamilyRoots: [family.root],
      now: () => FIXED_NOW,
      newId: () => PAGE_ID,
      onFilesWritten: () => undefined,
      runner: new TaskRunner(new EventHub()),
    });

    try {
      const beforeFp = await computeFamilyRootsFingerprint([family.root]);
      const first = await service.productionCatalog();
      expect(first.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);

      const compDir = join(family.root, 'compositions', 'nested');
      await mkdir(compDir, { recursive: true });
      const compFile = join(compDir, 'custom-note.txt');
      await writeFile(compFile, 'v1', 'utf8');

      const afterCreateFp = await computeFamilyRootsFingerprint([family.root]);
      expect(afterCreateFp).not.toBe(beforeFp);
      const second = await service.productionCatalog();
      expect(second.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(2);

      // Modifying the nested file inside compositions/ changes the fingerprint and reloads again.
      await writeFile(compFile, 'v2-longer-content', 'utf8');
      const bumped = new Date(Date.now() + 5_000);
      await utimes(compFile, bumped, bumped);

      const afterEditFp = await computeFamilyRootsFingerprint([family.root]);
      expect(afterEditFp).not.toBe(afterCreateFp);
      const third = await service.productionCatalog();
      expect(third.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(3);

      // Removing the file changes the fingerprint and triggers a clean catalog reload.
      await rm(compFile);
      const afterRemoveFp = await computeFamilyRootsFingerprint([family.root]);
      expect(afterRemoveFp).not.toBe(afterEditFp);

      const fourth = await service.productionCatalog();
      expect(fourth.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(4);
    } finally {
      await family.cleanup();
    }
  });

  it('ignores hidden files and node_modules while handling missing roots deterministically', async () => {
    const dir = await freshDir('catalog-fingerprint-ignore');
    try {
      await mkdir(join(dir, 'blocks', 'demo-block', '1.0.0'), { recursive: true });
      await mkdir(join(dir, 'compositions'), { recursive: true });
      await writeFile(join(dir, 'family.json'), '{"id":"demo"}', 'utf8');
      await writeFile(
        join(dir, 'blocks', 'demo-block', '1.0.0', 'block.json'),
        '{"id":"demo-block"}',
        'utf8',
      );

      const baseline = await computeFamilyRootsFingerprint([dir]);

      // Hidden files and node_modules must be ignored.
      await writeFile(join(dir, 'blocks', '.DS_Store'), 'noise', 'utf8');
      await writeFile(join(dir, 'compositions', '.gitkeep'), '', 'utf8');
      await mkdir(join(dir, 'blocks', 'node_modules', 'pkg'), { recursive: true });
      await writeFile(
        join(dir, 'blocks', 'node_modules', 'pkg', 'index.js'),
        'module.exports = 1;',
        'utf8',
      );

      const afterNoise = await computeFamilyRootsFingerprint([dir]);
      expect(afterNoise).toBe(baseline);

      // Modifying a real block file still invalidates.
      const blockManifest = join(dir, 'blocks', 'demo-block', '1.0.0', 'block.json');
      await writeFile(blockManifest, '{"id":"demo-block","v":2}', 'utf8');
      const bumped = new Date(Date.now() + 5_000);
      await utimes(blockManifest, bumped, bumped);

      const afterRealChange = await computeFamilyRootsFingerprint([dir]);
      expect(afterRealChange).not.toBe(baseline);

      // Missing root stays deterministic and does not throw.
      const missingRoot = join(dir, 'does-not-exist');
      const missingA = await computeFamilyRootsFingerprint([missingRoot]);
      const missingB = await computeFamilyRootsFingerprint([missingRoot]);
      expect(missingA).toBe(missingB);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
