import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { saveDeploySnapshot } from '../../../packages/skill-cli/src/deploy-sync/index.js';
import { createMcpServer, type JsonRpcResponse } from '../../../packages/skill-cli/src/index.js';
import {
  createV2Site,
  makeDeps,
  REPO_ROOT,
  removeDir,
  V2_LOCALE,
  writeFormalDist,
} from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

function findHostLeaks(text: string, siteRoot: string): string[] {
  const hits: string[] = [];
  for (const p of [siteRoot, REPO_ROOT, 'D:\\secret']) {
    for (const variant of [p, p.replaceAll('\\', '/'), p.replaceAll('\\', '\\\\')]) {
      if (text.includes(variant)) {
        hits.push(`contains:${variant}`);
      }
    }
  }
  const driveMatches = text.match(/[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;)}\]]*/gu);
  if (driveMatches !== null) {
    for (const m of driveMatches) {
      hits.push(`drive:${m}`);
    }
  }
  return hits;
}

function parseToolResult(resp: JsonRpcResponse | null): {
  isError?: boolean;
  json: Record<string, unknown>;
  rawText: string;
} {
  const ok = resp as Extract<JsonRpcResponse, { result: unknown }>;
  const result = ok.result as {
    isError?: boolean;
    content: readonly { type: string; text?: string }[];
  };
  const rawText = result.content[0]?.text ?? '{}';
  return {
    ...(result.isError === undefined ? {} : { isError: result.isError }),
    json: JSON.parse(rawText) as Record<string, unknown>,
    rawText,
  };
}

describe('Track 2C Gate 2 Regression: serverMode Host-Path Redaction & psb_publish_and_deploy Plan', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const d of dirs.splice(0)) {
      await removeDir(d);
    }
  });

  it('redacts host paths and rejects args.root override across all MCP tools in serverMode: true', async () => {
    const siteRoot = await createV2Site('w2c-srv-reg');
    dirs.push(siteRoot);
    const { deps } = makeDeps(siteRoot, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({
      root: siteRoot,
      quiet: true,
      serverMode: true,
      deps,
    });

    const call = async (name: string, args: Record<string, unknown>) => {
      const resp = await server.handleRequest({
        jsonrpc: '2.0',
        id: `${name}:${JSON.stringify(args)}`,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return parseToolResult(resp);
    };

    const leaksByCase: Record<string, string[]> = {};
    const recordIfLeak = (label: string, text: string) => {
      const leaks = findHostLeaks(text, siteRoot);
      if (leaks.length > 0) {
        leaksByCase[label] = leaks;
      }
    };

    for (const [label, name, args] of [
      ['psb_list_sites', 'psb_list_sites', {}],
      ['psb_switch_site', 'psb_switch_site', { root: 'D:\\secret' }],
      ['psb_import_and_rescan(dir)', 'psb_import_and_rescan', { directory: 'C:\\secret\\photos' }],
      [
        'psb_import_and_rescan(files)',
        'psb_import_and_rescan',
        { files: ['C:\\secret\\a.jpg'], rescanExif: true },
      ],
      [
        'psb_build_or_publish(export)',
        'psb_build_or_publish',
        { mode: 'export', outZipPath: 'C:\\secret\\site.zip' },
      ],
      [
        'psb_publish_and_deploy(export)',
        'psb_publish_and_deploy',
        { action: 'export', outZipPath: 'C:\\secret\\site.zip' },
      ],
    ] as const) {
      const res = await call(name, args);
      expect(res.isError, label).toBe(true);
      recordIfLeak(label, res.rawText);
    }

    const rootOverrideRejections: Record<string, boolean | undefined> = {};
    for (const [toolName, args] of [
      ['psb_site_overview', { root: 'D:\\secret' }],
      ['psb_run_check', { root: 'D:\\secret' }],
      ['psb_query_library', { root: 'D:\\secret' }],
      ['psb_discover_blocks', { root: 'D:\\secret' }],
      ['psb_search_blocks_catalog', { root: 'D:\\secret' }],
      ['psb_publish_and_deploy', { action: 'plan', root: 'D:\\secret' }],
      ['psb_list_pages_and_collections', { root: 'D:\\secret' }],
      ['psb_manage_proposals', { action: 'list', root: 'D:\\secret' }],
      ['psb_session_control', { action: 'status', root: 'D:\\secret' }],
      ['psb_custom_block_studio', { action: 'list', root: 'D:\\secret' }],
    ] as const) {
      const res = await call(toolName, args);
      rootOverrideRejections[toolName] = res.isError;
      recordIfLeak(`${toolName}(root=D:\\secret)`, res.rawText);
    }

    for (const [toolName, args] of [
      ['psb_site_overview', {}],
      ['psb_list_assets_and_works', {}],
      ['psb_list_pages_and_collections', {}],
      ['psb_manage_proposals', { action: 'list' }],
      ['psb_manage_proposals', { action: 'get_policy' }],
      ['psb_session_control', { action: 'status' }],
      ['psb_custom_block_studio', { action: 'list' }],
      ['psb_custom_block_studio', { action: 'read', blockId: 'missing' }],
      ['psb_get_deployments', {}],
    ] as const) {
      const res = await call(toolName, args);
      recordIfLeak(`${toolName}(normal)`, res.rawText);
    }

    expect(leaksByCase).toEqual({});
    expect(rootOverrideRejections).toEqual({
      psb_site_overview: true,
      psb_run_check: true,
      psb_query_library: true,
      psb_discover_blocks: true,
      psb_search_blocks_catalog: true,
      psb_publish_and_deploy: true,
      psb_list_pages_and_collections: true,
      psb_manage_proposals: true,
      psb_session_control: true,
      psb_custom_block_studio: true,
    });
  });

  it('psb_publish_and_deploy action=plan is read-only and lock-free across missing dist, no snapshot, and existing snapshot', async () => {
    const siteRoot = await createV2Site('w2c-deploy-plan-reg');
    dirs.push(siteRoot);
    const { deps } = makeDeps(siteRoot, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({
      root: siteRoot,
      quiet: true,
      serverMode: true,
      deps,
    });

    const callPlan = async (extra: Record<string, unknown> = {}) =>
      parseToolResult(
        await server.handleRequest({
          jsonrpc: '2.0',
          id: 'plan',
          method: 'tools/call',
          params: { name: 'psb_publish_and_deploy', arguments: { action: 'plan', ...extra } },
        }),
      );

    const missingPlan = await callPlan();
    expect(missingPlan.isError).toBe(false);
    expect(missingPlan.json['ok']).toBe(true);
    expect(missingPlan.json['built']).toBe(false);
    expect(missingPlan.json['reason']).toBe('dist-missing');
    expect(missingPlan.json['diff']).toBeNull();
    expect(existsSync(join(siteRoot, '.lock'))).toBe(false);
    expect(existsSync(join(siteRoot, '.studio'))).toBe(false);
    expect(findHostLeaks(missingPlan.rawText, siteRoot)).toEqual([]);

    await writeFormalDist(siteRoot, deps.version, V2_LOCALE);
    const noSnapPlan = await callPlan({ platform: 'cloudflare-pages' });
    expect(noSnapPlan.isError).toBe(false);
    expect(noSnapPlan.json['built']).toBe(true);
    expect(noSnapPlan.json['managedManifestFound']).toBe(false);
    expect(noSnapPlan.json['snapshotId']).toBeNull();
    const diffNoSnap = noSnapPlan.json['diff'] as {
      added: string[];
      updated: string[];
      deleted: string[];
      unchangedCount: number;
    };
    expect(diffNoSnap.added.length).toBeGreaterThan(0);
    expect(diffNoSnap.updated).toEqual([]);
    expect(diffNoSnap.deleted).toEqual([]);
    expect(diffNoSnap.unchangedCount).toBe(0);
    expect(existsSync(join(siteRoot, '.lock'))).toBe(false);
    expect(existsSync(join(siteRoot, '.studio', 'deploy-snapshots'))).toBe(false);
    expect(findHostLeaks(noSnapPlan.rawText, siteRoot)).toEqual([]);

    const updatedFile = diffNoSnap.added[0]!;
    const dummyBytes = Buffer.from('old-content', 'utf8');
    const dummySha = createHash('sha256').update(dummyBytes).digest('hex');
    const deletedBytes = Buffer.from('deleted-content', 'utf8');
    const deletedSha = createHash('sha256').update(deletedBytes).digest('hex');
    await saveDeploySnapshot(siteRoot, {
      snapshotId: '01JD8Q2W3X4Y5Z6A7B8C9DSNP1',
      platform: 'cloudflare-pages',
      targetKey: 'cloudflare-pages:demo-cf',
      files: [
        {
          path: updatedFile,
          sha256: dummySha,
          contentType: 'text/html',
          cacheControl: 'public, max-age=0',
          bytes: dummyBytes,
        },
        {
          path: 'stale-removed.html',
          sha256: deletedSha,
          contentType: 'text/html',
          cacheControl: 'public, max-age=0',
          bytes: deletedBytes,
        },
      ],
      now: () => new Date('2026-10-18T00:00:00.000Z'),
    });
    const studioBefore = await readdir(join(siteRoot, '.studio'), { recursive: true });
    const withSnapPlan = await callPlan({ platform: 'cloudflare-pages' });
    expect(withSnapPlan.isError).toBe(false);
    expect(withSnapPlan.json['built']).toBe(true);
    expect(withSnapPlan.json['managedManifestFound']).toBe(true);
    expect(withSnapPlan.json['snapshotId']).toBe('01JD8Q2W3X4Y5Z6A7B8C9DSNP1');
    const diffWithSnap = withSnapPlan.json['diff'] as {
      added: string[];
      updated: string[];
      deleted: string[];
      unchangedCount: number;
    };
    expect(diffWithSnap.updated).toContain(updatedFile);
    expect(diffWithSnap.deleted).toContain('stale-removed.html');
    expect(diffWithSnap.added).not.toContain(updatedFile);
    expect(existsSync(join(siteRoot, '.lock'))).toBe(false);
    const studioAfter = await readdir(join(siteRoot, '.studio'), { recursive: true });
    expect(studioAfter).toEqual(studioBefore);
    expect(findHostLeaks(withSnapPlan.rawText, siteRoot)).toEqual([]);
  });
});
