import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectV2Schema } from '../../../packages/core-schema/src/index.js';
import { createMcpServer, runBuild } from '../../../packages/skill-cli/src/index.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

describe('ADR-0122 MCP psb_update_copy_and_i18n footerLinks & full build output', () => {
  it('updates site.footerLinks via MCP in auto mode, rejects unsafe URLs, and builds into static HTML', async () => {
    const root = await copyMinimalFixture('adr122-mcp-footer-links');
    createdDirs.push(root);
    await upgradeDirToV2(root);
    await deriveOriginals(root);

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    // Reject unsafe URL
    const rejected = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'psb_update_copy_and_i18n',
        arguments: {
          updates: [
            {
              targetKind: 'project',
              footerLinks: [{ label: { 'zh-CN': 'Bad' }, url: 'javascript:alert(1)' }],
            },
          ],
        },
      },
    });
    expect((rejected as { result?: { isError?: boolean } }).result?.isError).toBe(true);

    // Apply valid ICP + MPS footer links (auto mode default on local stdio)
    const applied = await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'psb_update_copy_and_i18n',
        arguments: {
          noCommit: true,
          updates: [
            {
              targetKind: 'project',
              footerLinks: [
                {
                  label: { 'zh-CN': '京ICP备2026000001号-1' },
                  url: 'https://beian.miit.gov.cn/',
                },
                {
                  label: { 'zh-CN': '京公网安备 11010002000001号' },
                  url: 'https://beian.mps.gov.cn/#/query/webSearch?code=11010002000001',
                  icon: 'police-badge',
                },
              ],
            },
          ],
        },
      },
    });
    expect((applied as { result?: { isError?: boolean } }).result?.isError).not.toBe(true);

    const onDisk = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
    );
    expect(onDisk.site.footerLinks).toHaveLength(2);

    const built = await runBuild(
      { cwd: root, deps, json: true },
      {
        global: { root, waitSeconds: 0, noCommit: true, quiet: true },
        build: { locales: [], preview: false, allowPartial: false },
      },
    );
    expect(built.failure).toBeUndefined();

    const indexHtml = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
    expect(indexHtml).toContain('京ICP备2026000001号-1');
    expect(indexHtml).toContain('https://beian.miit.gov.cn/');
    expect(indexHtml).toContain('京公网安备 11010002000001号');
    expect(indexHtml).toContain('class="psb-footer-badge"');
    expect(indexHtml).toContain('target="_blank" rel="noopener noreferrer"');
  });
});
