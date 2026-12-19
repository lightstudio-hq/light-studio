import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ProjectV2Schema } from '../../../packages/core-schema/src/index.js';
import { sha256Hex } from '../../../packages/media/src/index.js';
import {
  RUNTIME_VENDORS_ENV,
  loadRuntimeVendors,
  main,
  systemDeps,
} from '../../../packages/skill-cli/src/index.js';
import { loadBlockSource } from '../../../packages/skill-cli/src/block-source.js';
import {
  BlockManifestSchema,
  FamilyManifestSchema,
  computeManifestDigest,
} from '../../../packages/templates/src/index.js';
import { syntheticFixture } from '../../support/block-build-fixture.js';
import { REPO_ROOT, makeDeps, removeDir } from './helpers.js';

const VENDOR_ROOT = join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors');
const EXPECTED_THREE_SHA = '16cf27816aab21466d75c37147d759855ca2a3ef890d51765400954c050938e1';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await removeDir(root);
});

async function prepareOfficialScriptedFixture(
  name: string,
  options: { runtimeAssets?: 'three'[]; viewportEffects?: boolean },
): Promise<{ root: string; familyRoot: string; scriptSha: string }> {
  const root = await syntheticFixture(name);
  roots.push(root);
  const familyRoot = join(root, 'templates', 'style-families', 'demo-family', '1.0.0');
  const blockDir = join(familyRoot, 'blocks', 's5-synthetic', '1.0.0');
  const block = BlockManifestSchema.parse(
    JSON.parse(await readFile(join(blockDir, 'block.json'), 'utf8')) as unknown,
  );
  const family = FamilyManifestSchema.parse(
    JSON.parse(await readFile(join(familyRoot, 'family.json'), 'utf8')) as unknown,
  );

  // Uses requestAnimationFrame & globalThis.THREE (which project-guarded AST checker forbids,
  // proving official host-reviewed blocks bypass project-guarded AST checks).
  const scriptSource =
    'export function init({ root, signal }) {\n' +
    '  const hasThree = typeof window !== "undefined" && Boolean(window.THREE);\n' +
    '  root.dataset.officialReady = hasThree ? "3d" : "2d";\n' +
    '  const id = requestAnimationFrame(() => {});\n' +
    '  return () => cancelAnimationFrame(id);\n' +
    '}\n';
  const scriptSha = sha256Hex(new TextEncoder().encode(scriptSource));
  await writeFile(join(blockDir, 'script.mjs'), scriptSource, 'utf8');

  block.provenance.status = 'approved';
  block.variants[0]!.files.script = {
    path: 'script.mjs',
    sha256: scriptSha,
    bytes: Buffer.byteLength(scriptSource, 'utf8'),
  };
  if (options.runtimeAssets !== undefined) {
    block.variants[0]!.runtimeAssets = options.runtimeAssets;
  }
  if (options.viewportEffects === true) {
    block.variants[0]!.layoutBehavior = { viewportEffects: true };
  }
  block.digest = computeManifestDigest(block);
  await writeFile(join(blockDir, 'block.json'), JSON.stringify(block), 'utf8');

  family.provenance.status = 'approved';
  family.blocks[0]!.digest = block.digest;
  family.digest = computeManifestDigest(family);
  await writeFile(join(familyRoot, 'family.json'), JSON.stringify(family), 'utf8');

  const project = ProjectV2Schema.parse(
    JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
  );
  if (project.site.styleFamily === null) throw new Error('Fixture style family missing');
  project.site.styleFamily.digest = family.digest;
  await writeFile(join(root, 'project.json'), JSON.stringify(project), 'utf8');

  return { root, familyRoot, scriptSha };
}

describe('B1-1 official script channel & offline Three.js vendor injection', () => {
  it('loads the vendored three.min.js with exact SHA-256 and probes it in systemDeps()', async () => {
    const vendors = await loadRuntimeVendors([VENDOR_ROOT]);
    expect(vendors.three).toBeDefined();
    expect(vendors.three?.bytes.byteLength).toBe(686479);
    expect(vendors.three?.sha256).toBe(EXPECTED_THREE_SHA);

    const empty = await loadRuntimeVendors([join(VENDOR_ROOT, '__does_not_exist__')]);
    expect(empty.three).toBeUndefined();

    const defaultDeps = systemDeps();
    expect(defaultDeps.runtimeVendorRoots).toContain(VENDOR_ROOT);
    expect(RUNTIME_VENDORS_ENV).toBe('PSB_RUNTIME_VENDORS');
  });

  it('builds approved official block with script.mjs + runtimeAssets:["three"] and emits three.min.js before boot.mjs', async () => {
    const { root, familyRoot, scriptSha } = await prepareOfficialScriptedFixture(
      'b1-official-3d-build',
      { runtimeAssets: ['three'], viewportEffects: true },
    );

    const loaded = await loadBlockSource(root, {
      toolVersion: '0.0.0-test',
      productionStyleFamilyRoots: [familyRoot],
      runtimeVendorRoots: [VENDOR_ROOT],
    });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.bundles[0]?.enhancement?.source).toContain('requestAnimationFrame');
    expect(loaded.bundles[0]?.enhancement).toMatchObject({
      sha256: scriptSha,
      admission: 'host-reviewed',
      motion: true,
    });
    expect(loaded.runtimeVendors.three?.sha256).toBe(EXPECTED_THREE_SHA);

    const { deps, out } = makeDeps(root, {
      productionStyleFamilyRoots: [familyRoot],
      runtimeVendorRoots: [VENDOR_ROOT],
    });
    const code = await main(['build', '--root', root, '--no-commit'], deps);
    expect(code, out.join('')).toBe(0);

    const html = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
    const threeTag = `<script defer src="/photos/zh-CN/assets/${EXPECTED_THREE_SHA}.js"></script>`;
    expect(html.split(threeTag)).toHaveLength(2);
    expect(html.indexOf(threeTag)).toBeLessThan(html.indexOf('<script type="module"'));
    expect(html).not.toContain("'unsafe-inline'");

    const emittedThree = await readFile(
      join(root, 'dist', 'zh-CN', 'assets', `${EXPECTED_THREE_SHA}.js`),
    );
    expect(emittedThree.byteLength).toBe(686479);

    const manifest = JSON.parse(
      await readFile(join(root, 'dist', 'zh-CN', 'site-manifest.json'), 'utf8'),
    ) as { resources: Array<{ path: string; kind: string; sha256: string }> };
    expect(manifest.resources).toContainEqual(
      expect.objectContaining({
        path: `assets/${EXPECTED_THREE_SHA}.js`,
        kind: 'script',
        sha256: EXPECTED_THREE_SHA,
      }),
    );
  });

  it('fails production CLI build with resource-missing when a 3D official block lacks runtimeVendorRoots', async () => {
    const { root, familyRoot } = await prepareOfficialScriptedFixture(
      'b1-official-3d-missing-vendor',
      { runtimeAssets: ['three'] },
    );

    const { deps, out } = makeDeps(root, {
      productionStyleFamilyRoots: [familyRoot],
      runtimeVendorRoots: [],
    });
    const code = await main(['build', '--root', root, '--no-commit'], deps);
    expect(code).not.toBe(0);
    expect(out.join('')).toContain('block.incompatible');
    expect(out.join('')).toContain('resource-missing');
  });

  it('emits 0 bytes of three.js in CLI build for scripted official block without runtimeAssets', async () => {
    const { root, familyRoot } = await prepareOfficialScriptedFixture(
      'b1-official-2d-script-build',
      {},
    );

    const { deps, out } = makeDeps(root, {
      productionStyleFamilyRoots: [familyRoot],
      runtimeVendorRoots: [VENDOR_ROOT],
    });
    const code = await main(['build', '--root', root, '--no-commit'], deps);
    expect(code, out.join('')).toBe(0);

    const html = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
    expect(html).not.toContain(EXPECTED_THREE_SHA);
    expect(html).not.toContain('<script defer');
    expect(html).toContain('<script type="module"');
  });
});
