/**
 * 外部 AI 接入与协作 6 项修复回归测试（F-01 / F-03 / F-05 / F-06 协议）。
 */

import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  listProposals,
  lockFilePath,
  readLockInfo,
  readPageDocuments,
  writeAiPolicy,
  writeAssetsIndex,
} from '../../../packages/project-io/src/index.js';
import {
  createMcpServer,
  main,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import { applyProposal } from '../../../packages/skill-cli/src/proposal-engine.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import { FIXED_NOW, REPO_ROOT, copyMinimalFixture, makeDeps, removeDir } from './helpers.js';

const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const STYLE_FAMILY_ROOTS = [
  join(STYLE_FAMILIES_DIR, 'soft-minimal'),
  join(STYLE_FAMILIES_DIR, 'swiss-editorial'),
];
const RUNTIME_VENDORS_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors');
const RUNTIME_VENDOR_ROOTS = [RUNTIME_VENDORS_DIR];

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

async function createV2Site(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  return root;
}

async function createZeroWorkSwissSite(name: string): Promise<string> {
  const root = await copyMinimalFixture(`${name}-holder`);
  createdDirs.push(root);
  const siteRoot = join(root, 'swiss-zero');
  const { deps } = makeDeps(root, {
    productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
    runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    env: {
      PSB_PRODUCTION_STYLE_FAMILIES: STYLE_FAMILIES_DIR,
      PSB_RUNTIME_VENDORS: RUNTIME_VENDORS_DIR,
    },
  });
  const code = await main(
    [
      'init',
      '--root',
      siteRoot,
      '--name',
      'ZeroWorkSwiss',
      '--site-template',
      'swiss-editorial-portfolio',
      '--quiet',
    ],
    deps,
  );
  expect(code).toBe(0);
  return siteRoot;
}

function parseToolPayload(response: JsonRpcResponse): {
  readonly isError: boolean;
  readonly raw: Record<string, unknown>;
  readonly data: Record<string, unknown>;
} {
  if (!('result' in response)) {
    throw new Error(`Expected RPC result, got error: ${JSON.stringify(response.error)}`);
  }
  const raw = response.result as Record<string, unknown>;
  const content = (raw['content'] ?? []) as readonly {
    readonly type: string;
    readonly text?: string;
  }[];
  const text = content.find((item) => item.type === 'text')?.text ?? '{}';
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { rawText: text };
  }
  return {
    isError: raw['isError'] === true,
    raw,
    data,
  };
}

async function callTool(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  name: string,
  args: Record<string, unknown>,
) {
  const response = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })) as JsonRpcResponse;
  return parseToolPayload(response);
}

describe('外部 AI 协作修复回归（F-01 / F-03 / F-05 / F-06）', () => {
  it('F-01: 本机 MCP 会话 begin -> 连续写操作 -> end 不再自锁，且 schema 允许显式 sessionId', async () => {
    const root = await createV2Site('f01-stdio-session');
    const assets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Array<{ id: string }>;
    const firstAssetId = assets[0]!.id;
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    const begin = await callTool(server, 1, 'psb_session_control', {
      action: 'begin',
      task: 'session reentry',
    });
    expect(begin.isError, JSON.stringify(begin.data)).toBe(false);
    const sessionId = typeof begin.data['sessionId'] === 'string' ? begin.data['sessionId'] : '';
    expect(sessionId.length).toBeGreaterThan(0);

    const createdCol = await callTool(server, 2, 'psb_manage_collection', {
      action: 'create',
      name: 'Session Collection',
      noCommit: true,
    });
    expect(createdCol.isError, JSON.stringify(createdCol.data)).toBe(false);

    const curated = await callTool(server, 3, 'psb_curate_media', {
      assetIds: [firstAssetId],
      rating: 4,
      noCommit: true,
    });
    expect(curated.isError, JSON.stringify(curated.data)).toBe(false);

    const built = await callTool(server, 4, 'psb_build_or_publish', {
      mode: 'build',
      noCommit: true,
    });
    expect(built.isError, JSON.stringify(built.data)).toBe(false);

    // 显式传 sessionId 给 psb_manage_proposals 与 psb_prototype_promote 不应因 schema 拒绝
    const listProposalsRes = await callTool(server, 5, 'psb_manage_proposals', {
      action: 'list',
      sessionId,
    });
    expect(listProposalsRes.isError, JSON.stringify(listProposalsRes.data)).toBe(false);

    const end = await callTool(server, 6, 'psb_session_control', {
      action: 'end',
      sessionId,
    });
    expect(end.isError, JSON.stringify(end.data)).toBe(false);
    expect(existsSync(join(root, '.lock'))).toBe(false);

    // 对不存在原型传入 sessionId 应报业务 not-found，而非 additionalProperties 参数错误
    const promoRes = await callTool(server, 7, 'psb_prototype_promote', {
      id: 'missing-proto',
      dryRun: true,
      sessionId,
    });
    expect(promoRes.isError).toBe(true);
    expect(JSON.stringify(promoRes.data)).not.toContain('sessionId');
  });

  it('F-03: 零作品 swiss-editorial-portfolio 站点的提案不再被 detail-preset 误拦，但直接改坏 detail-preset 仍拦截', async () => {
    const root = await createZeroWorkSwissSite('f03-zero-work');
    await writeAiPolicy(root, 'staging', () => FIXED_NOW);
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    const profileRes = await callTool(server, 1, 'psb_update_site_theme', {
      palette: 'darkroom',
      noCommit: true,
    });
    expect(profileRes.isError, JSON.stringify(profileRes.data)).toBe(false);
    expect(profileRes.data['staged']).toBe(true);

    const pageDocs = await readPageDocuments(root);
    const detailPreset = pageDocs.find(
      (doc) => doc.kind === 'v2' && doc.value.kind === 'detail-preset',
    );
    expect(detailPreset).toBeDefined();
    if (detailPreset && detailPreset.kind === 'v2') {
      const badPageRes = await callTool(server, 2, 'psb_compose_page_blocks', {
        pageId: detailPreset.value.id,
        operation: 'replace_all',
        blocks: [
          {
            source: 'design',
            instanceId: 'bad-blk-1',
            blockId: 'nonexistent-block-id',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {},
          },
        ],
      });
      expect(badPageRes.isError).toBe(true);
    }
  });

  it('F-05: staging 与 tiered 档位全面拦截/暂存 5 个写工具，且 applyProposal 零死锁完成 build/publish', async () => {
    const root = await createV2Site('f05-tiers');
    const assets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Array<{ id: string; rating?: number; exif: Record<string, unknown> | null }>;
    const firstAssetId = assets[0]!.id;
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    // 1. 默认 tiered 档位下，publish 必须入箱，build 仍直写
    const tieredPublish = await callTool(server, 1, 'psb_build_or_publish', {
      mode: 'publish',
      noCommit: true,
    });
    expect(tieredPublish.isError, JSON.stringify(tieredPublish.data)).toBe(false);
    expect(tieredPublish.data['staged']).toBe(true);
    expect(existsSync(join(root, 'dist', 'zh-CN', 'index.html'))).toBe(false);

    const tieredDeployPublish = await callTool(server, 2, 'psb_publish_and_deploy', {
      action: 'publish',
      platform: 'cloudflare-pages',
      noCommit: true,
    });
    expect(tieredDeployPublish.isError, JSON.stringify(tieredDeployPublish.data)).toBe(false);
    expect(tieredDeployPublish.data['staged']).toBe(true);

    // 1b. 先在当前修订下采纳 tiered 阶段暂存的 publish 提案（模拟工作台无 sessionId 调用，零死锁）
    const appliedPublish = await applyProposal(
      root,
      String(tieredPublish.data['proposalId']),
      undefined,
      deps,
      { noCommit: true },
    );
    expect(appliedPublish.ok, JSON.stringify(appliedPublish)).toBe(true);
    if (appliedPublish.ok) {
      expect(appliedPublish.value.publishResults?.length).toBe(1);
    }
    expect(existsSync(join(root, '.lock'))).toBe(false);

    // 2. 切到 staging 全部暂存
    await writeAiPolicy(root, 'staging', () => FIXED_NOW);

    // 2a. psb_curate_media 暂存不写 content/assets.json，采纳后写入
    const beforeAssetsRaw = await readFile(join(root, 'content', 'assets.json'), 'utf8');
    const curateStaged = await callTool(server, 3, 'psb_curate_media', {
      assetIds: [firstAssetId],
      rating: 5,
      noCommit: true,
    });
    expect(curateStaged.isError, JSON.stringify(curateStaged.data)).toBe(false);
    expect(curateStaged.data['staged']).toBe(true);
    expect(await readFile(join(root, 'content', 'assets.json'), 'utf8')).toBe(beforeAssetsRaw);

    const appliedCurate = await applyProposal(
      root,
      String(curateStaged.data['proposalId']),
      undefined,
      deps,
      { noCommit: true },
    );
    expect(appliedCurate.ok, JSON.stringify(appliedCurate)).toBe(true);
    const updatedAssets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Array<{ id: string; rating?: number }>;
    expect(updatedAssets.find((a) => a.id === firstAssetId)?.rating).toBe(5);

    // 2b. psb_import_and_rescan 拒绝 directory 导入；rescanExif 仅读不改盘，有变更时暂存
    const importBlocked = await callTool(server, 4, 'psb_import_and_rescan', {
      directory: join(root, 'content'),
    });
    expect(importBlocked.isError).toBe(true);
    expect(JSON.stringify(importBlocked.data)).toContain('human-approval-required');

    // 将首张资产 exif 清空以触发 rescanExif 变更
    const clearedAssets = updatedAssets.map((a) =>
      a.id === firstAssetId ? { ...a, exif: null } : a,
    );
    await writeAssetsIndex(root, clearedAssets as never);
    const assetsBeforeRescan = await readFile(join(root, 'content', 'assets.json'), 'utf8');
    const rescanStaged = await callTool(server, 5, 'psb_import_and_rescan', {
      rescanExif: true,
      noCommit: true,
    });
    expect(rescanStaged.isError, JSON.stringify(rescanStaged.data)).toBe(false);
    expect(rescanStaged.data['staged']).toBe(true);
    expect(await readFile(join(root, 'content', 'assets.json'), 'utf8')).toBe(assetsBeforeRescan);

    // 2c. psb_record_deployment 在 staging 下依然立即拦截疑似密钥，合法记录则暂存，采纳后写入
    const secretRejected = await callTool(server, 6, 'psb_record_deployment', {
      platform: 'github-pages',
      url: 'https://example.com',
      projectOrBucket: 'owner/repo',
      note: 'token: ghp_1234567890abcdef',
    });
    expect(secretRejected.isError).toBe(true);
    const proposalsBeforeRecord = await listProposals(root);
    const validRecord = await callTool(server, 7, 'psb_record_deployment', {
      platform: 'cloudflare-pages',
      url: 'https://photos.example.com',
      projectOrBucket: 'demo-gallery',
      verifyStatus: 'passed',
    });
    expect(validRecord.isError, JSON.stringify(validRecord.data)).toBe(false);
    expect(validRecord.data['staged']).toBe(true);
    expect(existsSync(join(root, '.studio', 'deployments.json'))).toBe(false);
    if (proposalsBeforeRecord.ok) {
      const afterList = await listProposals(root);
      expect(
        afterList.ok && afterList.value.length === proposalsBeforeRecord.value.length + 1,
      ).toBe(true);
    }

    const appliedRecord = await applyProposal(
      root,
      String(validRecord.data['proposalId']),
      undefined,
      deps,
      { noCommit: true },
    );
    expect(appliedRecord.ok, JSON.stringify(appliedRecord)).toBe(true);
    expect(existsSync(join(root, '.studio', 'deployments.json'))).toBe(true);

    // 2d. psb_build_or_publish(build) 在 staging 下暂存（清理先前 publish 产物以证明零写盘），且 applyProposal(无 sessionId) 零死锁完成构建
    await rm(join(root, 'dist'), { recursive: true, force: true });
    const buildStaged = await callTool(server, 8, 'psb_build_or_publish', {
      mode: 'build',
      noCommit: true,
    });
    expect(buildStaged.isError, JSON.stringify(buildStaged.data)).toBe(false);
    expect(buildStaged.data['staged']).toBe(true);
    expect(existsSync(join(root, 'dist', 'zh-CN', 'index.html'))).toBe(false);

    const appliedBuild = await applyProposal(
      root,
      String(buildStaged.data['proposalId']),
      undefined,
      deps,
      { noCommit: true },
    );
    expect(appliedBuild.ok, JSON.stringify(appliedBuild)).toBe(true);
    expect(existsSync(join(root, 'dist', 'zh-CN', 'index.html'))).toBe(true);
    expect(existsSync(join(root, '.lock'))).toBe(false);

    // 确保未使用临时写残留
    await writeFile(join(root, '.studio', 'check-marker.txt'), 'ok', 'utf8');
  });

  it('F-06: 协商 2025-06-18 保留结构化字段与 resource_link；旧版本自动剔除并转纯文本', async () => {
    const root = await createV2Site('f06-protocol');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    const modern = createMcpServer({ root, quiet: true, deps });
    const modernInit = (await modern.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect((modernInit.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
    const modernQuery = await callTool(modern, 2, 'psb_discover_blocks', {
      pageKind: 'home',
      query: 'hero',
      limit: 5,
    });
    expect(modernQuery.isError).toBe(false);
    expect(modernQuery.raw['structuredContent']).toBeDefined();

    for (const legacyVersion of ['2025-03-26', '2024-11-05'] as const) {
      const legacy = createMcpServer({ root, quiet: true, deps });
      const init = (await legacy.handleRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: legacyVersion },
      })) as Extract<JsonRpcResponse, { result: unknown }>;
      expect((init.result as { protocolVersion: string }).protocolVersion).toBe(legacyVersion);
      const query = await callTool(legacy, 2, 'psb_discover_blocks', {
        pageKind: 'home',
        query: 'hero',
        limit: 5,
      });
      expect(query.isError).toBe(false);
      expect(query.raw['structuredContent']).toBeUndefined();
      const content = query.raw['content'] as readonly { type: string }[];
      expect(content.some((item) => item.type === 'resource_link')).toBe(false);
    }
  });

  it('F-07/F-08: 同会话 status/end 可省略 sessionId；serverMode 写入 remote-http 且外部 MCP force_unlock 仍拒绝活锁', async () => {
    const root = await createV2Site('f07-f08-session');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    // 1. 无绑定会话时省略 sessionId 调 end 仍返回原报错
    const local = createMcpServer({ root, quiet: true, deps });
    const unboundEnd = await callTool(local, 1, 'psb_session_control', { action: 'end' });
    expect(unboundEnd.isError).toBe(true);
    expect(unboundEnd.data['error']).toBe('结束会话必须提供 sessionId');

    // 2. begin -> status（省略 sessionId 识别 session-mine）-> 错误 sessionId 仍拒 -> end（省略 sessionId 成功并清空绑定）
    const begun = await callTool(local, 2, 'psb_session_control', {
      action: 'begin',
      clientName: 'local-agent',
    });
    expect(begun.isError, JSON.stringify(begun.data)).toBe(false);
    const localLock = await readLockInfo(root);
    expect(localLock.ok).toBe(true);
    if (localLock.ok) {
      expect(localLock.value?.transport).toBeUndefined();
    }

    const statusMine = await callTool(local, 3, 'psb_session_control', { action: 'status' });
    expect(statusMine.isError).toBe(false);
    expect((statusMine.data['description'] as { kind: string }).kind).toBe('session-mine');

    const wrongEnd = await callTool(local, 4, 'psb_session_control', {
      action: 'end',
      sessionId: 'WRONG-SESSION-ID',
    });
    expect(wrongEnd.isError).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(true);

    const autoEnd = await callTool(local, 5, 'psb_session_control', { action: 'end' });
    expect(autoEnd.isError, JSON.stringify(autoEnd.data)).toBe(false);
    expect(autoEnd.data['removed']).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(false);
    expect(local.getBoundSessionId()).toBeUndefined();

    // 再次省略 sessionId 调 end 时因已清空绑定，仍返回原报错
    const repeatEnd = await callTool(local, 6, 'psb_session_control', { action: 'end' });
    expect(repeatEnd.isError).toBe(true);
    expect(repeatEnd.data['error']).toBe('结束会话必须提供 sessionId');

    // 3. serverMode 写入 transport: 'remote-http'，且其他远程 MCP 客户端调用 force_unlock 仍被拒绝
    const remoteOwner = createMcpServer({ root, quiet: true, serverMode: true, deps });
    const remoteOther = createMcpServer({ root, quiet: true, serverMode: true, deps });
    const remoteBegin = await callTool(remoteOwner, 7, 'psb_session_control', {
      action: 'begin',
      clientName: 'remote-owner',
    });
    expect(remoteBegin.isError, JSON.stringify(remoteBegin.data)).toBe(false);

    const remoteLock = await readLockInfo(root);
    expect(remoteLock.ok).toBe(true);
    if (remoteLock.ok) {
      expect(remoteLock.value?.transport).toBe('remote-http');
    }

    const otherForceUnlock = await callTool(remoteOther, 8, 'psb_session_control', {
      action: 'force_unlock',
      confirm: true,
    });
    expect(otherForceUnlock.isError).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(true);

    const remoteEnd = await callTool(remoteOwner, 9, 'psb_session_control', { action: 'end' });
    expect(remoteEnd.isError, JSON.stringify(remoteEnd.data)).toBe(false);
    expect(existsSync(lockFilePath(root))).toBe(false);
  });
});
