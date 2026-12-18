import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from '../../../packages/skill-cli/src/main.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

describe('v2 CLI write session', () => {
  it('uses explicit v2 permission while preserving session ownership and refusing future versions', async () => {
    const root = await copyMinimalFixture('s6-v2-session');
    try {
      await upgradeDirToV2(root);
      await deriveOriginals(root);
      const { deps, out } = makeDeps(root, {
        productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
        runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      });
      expect(await main(['session', 'begin'], deps)).toBe(0);
      const lock = JSON.parse(await readFile(join(root, '.lock'), 'utf8')) as { sessionId: string };
      expect(
        await main(['session', 'status', '--session', lock.sessionId, '--assert-writable'], deps),
      ).toBe(0);
      expect(await main(['session', 'begin'], deps)).toBe(3);
      expect(await main(['session', 'end', '--session', lock.sessionId], deps)).toBe(0);
      expect(existsSync(join(root, '.lock'))).toBe(false);
      expect(out.length).toBeGreaterThan(0);
    } finally {
      await removeDir(root);
    }
  });

  it('refuses session end and keeps .lock when blocking check errors exist', async () => {
    const root = await copyMinimalFixture('s6-v2-session-blocking');
    try {
      await upgradeDirToV2(root);
      await deriveOriginals(root);
      const { deps } = makeDeps(root, {
        productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
        runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      });
      expect(await main(['session', 'begin'], deps)).toBe(0);
      const lock = JSON.parse(await readFile(join(root, '.lock'), 'utf8')) as { sessionId: string };
      await writeFile(
        join(root, 'content', 'pages', '01JD8Q2W3X4Y5Z6A7B8C9D0E3H.md'),
        'broken',
        'utf8',
      );
      expect(await main(['session', 'end', '--session', lock.sessionId], deps)).not.toBe(0);
      expect(existsSync(join(root, '.lock'))).toBe(true);
    } finally {
      await removeDir(root);
    }
  });
});
