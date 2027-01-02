/**
 * `psb mcp` 标准 stdio JSON-RPC 2.0 服务契约测试（ADR-0103 / D-304）：
 * 1. 内存态双帧协议（NDJSON + Content-Length）、错误码与资源/提示词；
 * 2. 真实 v2 站点上的 5 只读工具（含 EXIF GPS 剥离、597 板块目录搜索）与 5 受控写盘工具
 *    （锁拦截、板块草稿校验、建合集/建作品/改首页/改主题/真构建导出 HTML）；
 * 3. 真实子进程 `psb mcp` 管道端到端测试（验证 stdout 绝无任何非 JSON-RPC 文本）。
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { readPageDocuments, readProjectDocument } from '../../../packages/project-io/src/index.js';
import {
  createMcpServer,
  main,
  runMcpStdio,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import {
  JsonRpcFrameParser,
  encodeJsonRpcFrame,
} from '../../../packages/skill-cli/src/mcp/protocol.js';
import { MAX_PENDING_FRAMES } from '../../../packages/skill-cli/src/mcp/server.js';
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

async function createV2Site(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  return root;
}

function parseToolJson(result: unknown): Record<string, unknown> {
  const record = result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return JSON.parse(record.content[0]?.text ?? '{}') as Record<string, unknown>;
}

async function callTool(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly data: Record<string, unknown> }> {
  const response = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })) as Extract<JsonRpcResponse, { result: unknown }>;
  const result = response.result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return {
    isError: result.isError === true,
    data: parseToolJson(result),
  };
}

describe('psb mcp 协议与传输层', () => {
  it('同时支持 NDJSON 与 Content-Length 帧头，并能处理分片粘包与标准错误码', () => {
    const parser = new JsonRpcFrameParser();
    const ndjson = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`;
    const partA = ndjson.slice(0, 12);
    const partB = ndjson.slice(12);
    expect(parser.push(partA)).toEqual([]);
    const parsedNdjson = parser.push(partB);
    expect(parsedNdjson).toHaveLength(1);
    expect(parsedNdjson[0]?.mode).toBe('ndjson');
    expect(JSON.parse(parsedNdjson[0]!.raw)).toEqual({ jsonrpc: '2.0', id: 1, method: 'ping' });

    const clParser = new JsonRpcFrameParser();
    const body = JSON.stringify({ jsonrpc: '2.0', id: '你好', method: 'ping' });
    const frame = `Content-Length: ${String(Buffer.byteLength(body, 'utf8'))}\r\n\r\n${body}`;
    const frames = clParser.push(Buffer.from(frame, 'utf8'));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.mode).toBe('content-length');
    expect(JSON.parse(frames[0]!.raw)).toEqual({ jsonrpc: '2.0', id: '你好', method: 'ping' });

    const encoded = encodeJsonRpcFrame({ jsonrpc: '2.0', id: 1, result: {} }, 'content-length');
    expect(encoded.startsWith('Content-Length: ')).toBe(true);
    expect(encoded).toContain('\r\n\r\n{"jsonrpc":"2.0"');
  });

  it('支持 initialize / ping / tools / resources / prompts 及标准 -32700 / -32601 / -32602 错误响应', async () => {
    const root = await createV2Site('mcp-protocol');
    const { deps, err } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: false, deps });

    const badJson = await server.processRawFrame('{not-json');
    expect(badJson).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700 },
    });

    const initRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', clientInfo: { name: 'vitest', version: '1.0' } },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect(initRes.result).toMatchObject({
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'light-studio-psb' },
    });
    expect(err.join('')).toContain('initialized (2024-11-05)');

    const notifyRes = await server.handleRequest({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notifyRes).toBeNull();

    const pingRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'ping',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    expect(pingRes.result).toEqual({});

    const unknownMethod = await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'unknown/method',
    });
    expect(unknownMethod).toMatchObject({ error: { code: -32601 } });

    const invalidToolParams = await server.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {},
    });
    expect(invalidToolParams).toMatchObject({ error: { code: -32602 } });

    const toolsRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const toolsPayload = toolsRes.result as { tools: Array<{ name: string }> };
    expect(toolsPayload.tools.map((t) => t.name)).toEqual([
      'psb_site_overview',
      'psb_list_assets_and_works',
      'psb_list_pages_and_collections',
      'psb_search_blocks_catalog',
      'psb_run_check',
      'psb_create_work',
      'psb_manage_collection',
      'psb_update_page_blocks',
      'psb_update_site_theme',
      'psb_build_or_publish',
      'psb_deploy_check',
      'psb_get_deployments',
      'psb_record_deployment',
      'psb_session_control',
      'psb_list_sites',
      'psb_switch_site',
      'psb_query_library',
      'psb_curate_media',
      'psb_import_and_rescan',
      'psb_discover_blocks',
      'psb_inspect_block',
      'psb_custom_block_studio',
      'psb_preview_and_audit',
      'psb_manage_proposals',
      'psb_upsert_works_and_collections',
      'psb_manage_pages_and_nav',
      'psb_compose_page_blocks',
      'psb_update_copy_and_i18n',
      'psb_style_and_protection',
      'psb_prototype_init',
      'psb_prototype_check',
      'psb_prototype_promote',
      'psb_prototype_clone_block',
      'psb_publish_and_deploy',
    ]);

    const resList = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'resources/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const resourcesPayload = resList.result as { resources: Array<{ uri: string }> };
    expect(resourcesPayload.resources.map((r) => r.uri)).toEqual([
      'psb://site/overview',
      'psb://catalog/official-blocks',
      'psb://site/theme-options',
      'psb://catalog/taxonomy',
      'psb://site/theme-tokens',
      'psb://site/taste-profile',
      'psb://studio/selection',
      'ui://light-studio/prototype-lab',
    ]);

    const themeResource = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'resources/read',
      params: { uri: 'psb://site/theme-options' },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const themeContents = (themeResource.result as { contents: Array<{ text: string }> }).contents;
    expect(JSON.parse(themeContents[0]!.text)).toMatchObject({
      palette: ['darkroom', 'cinema', 'paper', 'pure'],
    });

    const promptsRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'prompts/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const promptsPayload = promptsRes.result as { prompts: Array<{ name: string }> };
    expect(promptsPayload.prompts).toHaveLength(6);

    const promptGet = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'prompts/get',
      params: { name: 'plan-photography-site', arguments: { focus: '街头人文' } },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const promptMessages = (promptGet.result as { messages: Array<{ content: { text: string } }> })
      .messages;
    expect(promptMessages[0]!.content.text).toContain('街头人文');
  });
});

describe('psb mcp 工具读写闭环与安全边界', () => {
  it('只读工具返回站点概览、剥离 GPS 的素材列表与 597 块官方板块搜索', async () => {
    const root = await createV2Site('mcp-readonly');
    // 在 assets.json 写入一个测试 GPS 坐标，验证 MCP 绝不泄露 location。
    const assetsPath = join(root, 'content', 'assets.json');
    const assets = JSON.parse(await readFile(assetsPath, 'utf8')) as Array<Record<string, unknown>>;
    assets[0] = {
      ...assets[0],
      exif: {
        capturedAt: '2026-10-01T10:00:00.000Z',
        camera: 'Leica M11',
        lens: 'Summilux 35mm',
        focalLength: '35mm',
        aperture: 'f/2',
        shutter: '1/500s',
        iso: 100,
        location: { lat: 31.2304, lon: 121.4737 },
        readOk: true,
      },
    };
    await writeFile(assetsPath, `${JSON.stringify(assets, null, 2)}\n`, 'utf8');

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    const overviewRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'psb_site_overview', arguments: {} },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const overview = parseToolJson(overviewRes.result);
    expect(overview['kind']).toBe('v2');
    expect((overview['counts'] as Record<string, number>)['assets']).toBeGreaterThan(0);

    const assetsRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'psb_list_assets_and_works', arguments: {} },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const assetsPayload = parseToolJson(assetsRes.result);
    const firstAsset = (assetsPayload['assets'] as Array<Record<string, unknown>>)[0]!;
    const exif = firstAsset['exif'] as Record<string, unknown>;
    expect(exif['camera']).toBe('Leica M11');
    expect(exif).not.toHaveProperty('location');
    expect(JSON.stringify(assetsPayload)).not.toContain('31.2304');

    const catalogRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'psb_search_blocks_catalog',
        arguments: { pageKind: 'home', limit: 10 },
      },
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const catalogPayload = parseToolJson(catalogRes.result);
    expect(catalogPayload['totalOfficialBlocks']).toBe(597);
    expect((catalogPayload['items'] as unknown[]).length).toBeGreaterThan(0);
  });

  it('写入工具完整串联：建合集 → 建作品 → 改首页板块 → 改主题 → 构建导出真实 HTML，并受 .lock 与草稿校验保护', async () => {
    const root = await copyMinimalFixture('mcp-write-flow');
    createdDirs.push(root);
    // 在派生前补入一张未归档的 1×1 PNG 素材，避免与 minimal 样本已有单图作品触发冲突。
    const extraPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
      'base64',
    );
    const extraSha = createHash('sha256').update(extraPng).digest('hex');
    const extraRel = `assets/originals/${extraSha}.png`;
    await writeFile(join(root, ...extraRel.split('/')), extraPng);
    const extraAssetId = '01JD8Q2W3X4Y5Z6A7B8C9D0ZZ9';
    const assetsFile = join(root, 'content', 'assets.json');
    const currentAssets = JSON.parse(await readFile(assetsFile, 'utf8')) as Array<
      Record<string, unknown>
    >;
    currentAssets.push({
      id: extraAssetId,
      sha256: extraSha,
      bytes: extraPng.byteLength,
      mime: 'image/png',
      width: 1,
      height: 1,
      originalPath: extraRel,
      importedAt: '2026-10-18T00:00:00.000Z',
      title: '第二张测试图',
      text: { 'zh-CN': '新增未归档素材' },
      exif: null,
      params: [],
    });
    await writeFile(assetsFile, `${JSON.stringify(currentAssets, null, 2)}\n`, 'utf8');
    await upgradeDirToV2(root);
    await deriveOriginals(root);

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    // 1. 取未归档素材 id 与首页 id
    const assetsList = parseToolJson(
      (
        (await server.handleRequest({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'psb_list_assets_and_works', arguments: { kind: 'unassigned' } },
        })) as Extract<JsonRpcResponse, { result: unknown }>
      ).result,
    );
    const firstAssetId = (assetsList['assets'] as Array<{ id: string }>)[0]!.id;
    expect(firstAssetId).toBe(extraAssetId);

    const pagesList = parseToolJson(
      (
        (await server.handleRequest({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'psb_list_pages_and_collections', arguments: {} },
        })) as Extract<JsonRpcResponse, { result: unknown }>
      ).result,
    );
    const homePage = (pagesList['pages'] as Array<{ id: string; kind: string }>).find(
      (p) => p.kind === 'home',
    )!;

    // 2. 创建合集
    const createColRes = await callTool(server, 3, 'psb_manage_collection', {
      action: 'create',
      name: '秋日街头',
      noCommit: true,
    });
    expect(createColRes.isError).toBe(false);
    const createdCol = createColRes.data['collection'] as { id: string; name: string };
    expect(createdCol.name).toBe('秋日街头');

    // 3. 创建作品并自动归入合集
    const createWorkRes = await callTool(server, 4, 'psb_create_work', {
      assetIds: [firstAssetId],
      title: '梧桐雨后',
      collectionId: createdCol.id,
      text: { 'zh-CN': '午后街角', en: 'Rainy street corner' },
      noCommit: true,
    });
    expect(createWorkRes.isError).toBe(false);
    expect(createWorkRes.data['kind']).toBe('single');

    // 4. 搜一个真实首页板块并自动补齐所需绑定后追加到首页
    const createdWorkId = createWorkRes.data['id'] as string;
    const catalogRes = await callTool(server, 5, 'psb_search_blocks_catalog', {
      pageKind: 'home',
      familyId: 'swiss-editorial',
      limit: 50,
    });
    const catalogItems = catalogRes.data['items'] as Array<{
      blockId: string;
      inputs: Array<{ name: string; type: string; required: boolean }>;
    }>;
    const candidateBlock =
      catalogItems.find((b) =>
        b.inputs.every(
          (i) => !i.required || i.type === 'text' || i.type === 'works' || i.type === 'collection',
        ),
      ) ?? catalogItems[0]!;
    const bindings: Record<string, unknown> = {};
    for (const input of candidateBlock.inputs) {
      if (!input.required) {
        continue;
      }
      if (input.type === 'text') {
        bindings[input.name] = {
          type: 'text',
          value: { 'zh-CN': '光影新章', en: 'New Chapter' },
        };
      } else if (input.type === 'works') {
        bindings[input.name] = { type: 'works', workIds: [createdWorkId] };
      } else if (input.type === 'collection') {
        bindings[input.name] = {
          type: 'collection',
          collectionId: createdCol.id,
          includeDescendants: true,
          selection: 'all',
        };
      }
    }

    const updatePageRes = await callTool(server, 6, 'psb_update_page_blocks', {
      pageId: homePage.id,
      operation: 'append',
      blocks: [{ blockId: candidateBlock.blockId, familyId: 'swiss-editorial', bindings }],
      noCommit: true,
    });
    expect(updatePageRes.isError, JSON.stringify(updatePageRes.data)).toBe(false);

    // 5. 传入不存在的板块应被校验层拦截且不改盘
    const beforePages = await readPageDocuments(root);
    const beforeHomeCount = (
      beforePages.find((p) => p.value.id === homePage.id) as {
        value: { layout: { blocks: unknown[] } };
      }
    ).value.layout.blocks.length;

    const badPageRes = await callTool(server, 7, 'psb_update_page_blocks', {
      pageId: homePage.id,
      operation: 'append',
      blocks: [{ blockId: 'non-existent-block-id', familyId: 'swiss-editorial' }],
      noCommit: true,
    });
    expect(badPageRes.isError).toBe(true);
    const afterPages = await readPageDocuments(root);
    const afterHomeCount = (
      afterPages.find((p) => p.value.id === homePage.id) as {
        value: { layout: { blocks: unknown[] } };
      }
    ).value.layout.blocks.length;
    expect(afterHomeCount).toBe(beforeHomeCount);

    // 6. 更新站点主题
    const themeRes = await callTool(server, 8, 'psb_update_site_theme', {
      palette: 'darkroom',
      fontPair: 'serif-editorial',
      radiusTier: 'soft',
      noCommit: true,
    });
    expect(themeRes.isError).toBe(false);
    const projectDoc = await readProjectDocument(root);
    expect(projectDoc.ok && projectDoc.value.kind === 'v2').toBe(true);
    if (projectDoc.ok && projectDoc.value.kind === 'v2') {
      expect(projectDoc.value.value.site.theme?.palette).toBe('darkroom');
    }

    // 7. 触发正式构建并验证 dist HTML 产出
    const buildRes = await callTool(server, 9, 'psb_build_or_publish', {
      mode: 'build',
      noCommit: true,
    });
    expect(buildRes.isError, JSON.stringify(buildRes.data)).toBe(false);
    expect(existsSync(join(root, 'dist', 'zh-CN', 'index.html'))).toBe(true);

    // 8. 外来 .lock 存在时写工具必须拒绝且不写盘
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        pid: process.pid,
        host: 'other-machine',
        startedAt: new Date().toISOString(),
        appVersion: '0.0.0',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H',
      }),
      'utf8',
    );
    const lockedRes = await callTool(server, 10, 'psb_update_site_theme', {
      palette: 'pure',
      noCommit: true,
    });
    expect(lockedRes.isError).toBe(true);
  }, 90_000);
});

describe('psb mcp 真实流与子进程 stdio 端到端', () => {
  it('main(["mcp", ...]) 走内存流闭环且 stdout 绝无非 JSON-RPC 杂音', async () => {
    const root = await createV2Site('mcp-main-stream');
    const stdin = new PassThrough();
    const stdoutChunks: string[] = [];
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      stdin,
      stdout: (text) => stdoutChunks.push(text),
    });

    const running = main(['mcp', '--root', root, '--quiet'], deps);
    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`,
    );
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'psb_run_check', arguments: { level: 'save' } } })}\n`,
    );
    stdin.end();

    const exitCode = await running;
    expect(exitCode).toBe(0);
    const lines = stdoutChunks
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number; result: unknown });
    expect(lines).toHaveLength(2);
    expect(lines[0]!.id).toBe(1);
    expect(lines[1]!.id).toBe(2);
    expect(parseToolJson(lines[1]!.result)).toHaveProperty('passed');
  });

  it('真实子进程启动 psb mcp 并通过 stdin/stdout 完成完整 JSON-RPC 握手与工具调用', async () => {
    const root = await createV2Site('mcp-spawn');
    const child = spawn(
      process.execPath,
      [join(REPO_ROOT, 'scripts', 'psb.mjs'), 'mcp', '--root', root, '--quiet'],
      {
        cwd: REPO_ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );

    const stdoutData: Buffer[] = [];
    const stderrData: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdoutData.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrData.push(chunk));

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/call', params: { name: 'psb_site_overview', arguments: {} } })}\n`,
    );
    child.stdin.end();

    const code = await new Promise<number | null>((resolveExit, rejectExit) => {
      child.once('error', rejectExit);
      child.once('exit', resolveExit);
    });

    const stdoutText = Buffer.concat(stdoutData).toString('utf8').trim();
    const stderrText = Buffer.concat(stderrData).toString('utf8');
    expect(code, `stderr: ${stderrText}`).toBe(0);
    const lines = stdoutText.split('\n');
    expect(lines).toHaveLength(2);
    const res1 = JSON.parse(lines[0]!) as {
      jsonrpc: string;
      id: number;
      result: { serverInfo: { name: string } };
    };
    const res2 = JSON.parse(lines[1]!) as { jsonrpc: string; id: number; result: unknown };
    expect(res1.jsonrpc).toBe('2.0');
    expect(res1.id).toBe(101);
    expect(res1.result.serverInfo.name).toBe('light-studio-psb');
    expect(res2.id).toBe(102);
    expect(parseToolJson(res2.result)['kind']).toBe('v2');
  }, 30_000);

  it('runMcpStdio 支持 Content-Length 模式收发报文', async () => {
    const root = await createV2Site('mcp-cl-stream');
    const stdin = new PassThrough();
    const outChunks: string[] = [];
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      stdin,
      stdout: (text) => outChunks.push(text),
    });

    const task = runMcpStdio({ root, quiet: true, deps });
    const req = JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' });
    stdin.write(`Content-Length: ${String(Buffer.byteLength(req, 'utf8'))}\r\n\r\n${req}`);
    stdin.end();

    expect(await task).toBe(0);
    const rawOut = outChunks.join('');
    expect(rawOut.startsWith('Content-Length: ')).toBe(true);
    const body = rawOut.split('\r\n\r\n')[1] ?? '';
    expect(JSON.parse(body)).toEqual({ jsonrpc: '2.0', id: 9, result: {} });
  });

  it('psb_get_deployments / psb_record_deployment / psb_deploy_check 支持建账记录、密钥拦截与本地产物检查', async () => {
    const root = await createV2Site('mcp-deploy-tools');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    const initial = await callTool(server, 30, 'psb_get_deployments', {});
    expect(initial.isError).toBe(false);
    expect(initial.data['exists']).toBe(false);

    const rejected = await callTool(server, 31, 'psb_record_deployment', {
      platform: 'github-pages',
      url: 'https://user.github.io/demo/',
      projectOrBucket: 'user/demo',
      note: 'token=ghp_1234567890abcdef',
    });
    expect(rejected.isError).toBe(true);

    const built = await callTool(server, 32, 'psb_build_or_publish', {
      mode: 'build',
      noCommit: true,
    });
    expect(built.isError).toBe(false);

    const checkRes = await callTool(server, 33, 'psb_deploy_check', {
      platform: 'github-pages',
    });
    expect(checkRes.isError).toBe(false);
    expect(checkRes.data['status']).toBe('passed');

    const recorded = await callTool(server, 34, 'psb_record_deployment', {
      platform: 'github-pages',
      url: 'https://user.github.io/demo/',
      basePath: '/demo',
      projectOrBucket: 'user/demo',
      editionTag: 'v1.0',
      verifyStatus: 'passed',
      filesCount: 25,
    });
    expect(recorded.isError).toBe(false);
    expect(recorded.data['historyCount']).toBe(1);

    const after = await callTool(server, 35, 'psb_get_deployments', {});
    expect(after.isError).toBe(false);
    expect(after.data['exists']).toBe(true);
  });

  it('LS-NEW-002：psb_upsert_works_and_collections 与 psb_manage_pages_and_nav 合并多语言字段并拒绝非字符串值', async () => {
    const root = await copyMinimalFixture('mcp-ls-new-002');
    createdDirs.push(root);
    const extraPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
      'base64',
    );
    const extraSha = createHash('sha256').update(extraPng).digest('hex');
    const extraRel = `assets/originals/${extraSha}.png`;
    await writeFile(join(root, ...extraRel.split('/')), extraPng);
    const extraAssetId = '01JD8Q2W3X4Y5Z6A7B8C9D0ZZ8';
    const extraAssetId2 = '01JD8Q2W3X4Y5Z6A7B8C9D0ZZ7';
    const assetsFile = join(root, 'content', 'assets.json');
    const currentAssets = JSON.parse(await readFile(assetsFile, 'utf8')) as Array<
      Record<string, unknown>
    >;
    currentAssets.push(
      {
        id: extraAssetId,
        sha256: extraSha,
        bytes: extraPng.byteLength,
        mime: 'image/png',
        width: 1,
        height: 1,
        originalPath: extraRel,
        importedAt: '2026-10-18T00:00:00.000Z',
        title: '组照测试图 A',
        text: {},
        exif: null,
        params: [],
      },
      {
        id: extraAssetId2,
        sha256: extraSha,
        bytes: extraPng.byteLength,
        mime: 'image/png',
        width: 1,
        height: 1,
        originalPath: extraRel,
        importedAt: '2026-10-18T00:00:00.000Z',
        title: '组照测试图 B',
        text: {},
        exif: null,
        params: [],
      },
    );
    await writeFile(assetsFile, `${JSON.stringify(currentAssets, null, 2)}\n`, 'utf8');
    await upgradeDirToV2(root);
    await deriveOriginals(root);

    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    // 1. 创建含多语言名称的合集 + 含多语言标题、简介、单帧说明的组照作品
    const colCreate = await callTool(server, 41, 'psb_upsert_works_and_collections', {
      collections: [{ name: '海边', nameLocalized: { en: 'Coast' }, order: 0 }],
      noCommit: true,
    });
    expect(colCreate.isError, JSON.stringify(colCreate.data)).toBe(false);
    expect(colCreate.data['staged']).toBe(false);
    const listedCols = await callTool(server, 411, 'psb_list_pages_and_collections', {});
    expect(listedCols.isError).toBe(false);
    const colId = (
      listedCols.data['collections'] as Array<{
        id: string;
        nameLocalized?: Record<string, string>;
      }>
    ).find((c) => c.nameLocalized?.['en'] === 'Coast')!.id;

    const workCreate = await callTool(server, 42, 'psb_upsert_works_and_collections', {
      works: [
        {
          assetIds: [extraAssetId, extraAssetId2],
          title: '潮汐',
          titleLocalized: { en: 'Tide' },
          text: { 'zh-CN': '清晨海浪' },
          sceneNotesLocalized: { [extraAssetId]: { en: 'First wave' } },
        },
      ],
      noCommit: true,
    });
    expect(workCreate.isError, JSON.stringify(workCreate.data)).toBe(false);
    const createdAssets = await callTool(server, 43, 'psb_list_assets_and_works', {});
    const createdWorkId = (
      createdAssets.data['works'] as Array<{ id: string; title: string }>
    ).find((w) => w.title === '潮汐')!.id;

    // 2. 增量更新多语言字段：旧语言必须保留，新语言必须合并
    const colUpdate = await callTool(server, 44, 'psb_upsert_works_and_collections', {
      collections: [{ id: colId, nameLocalized: { ja: '海辺' } }],
      works: [
        {
          id: createdWorkId,
          titleLocalized: { ja: '潮' },
          text: { en: 'Morning wave' },
          sceneNotesLocalized: { [extraAssetId]: { ja: '最初の波' } },
        },
      ],
      noCommit: true,
    });
    expect(colUpdate.isError, JSON.stringify(colUpdate.data)).toBe(false);

    const listedColsAfter = await callTool(server, 441, 'psb_list_pages_and_collections', {});
    const colAfter = (
      listedColsAfter.data['collections'] as Array<{
        id: string;
        nameLocalized?: Record<string, string>;
      }>
    ).find((c) => c.id === colId)!;
    expect(colAfter.nameLocalized).toEqual({ en: 'Coast', ja: '海辺' });

    const workMd = await readFile(join(root, 'content', 'works', `${createdWorkId}.md`), 'utf8');
    expect(workMd).toContain('en: Tide');
    expect(workMd).toContain('ja: 潮');
    expect(workMd).toContain('zh-CN: 清晨海浪');
    expect(workMd).toContain('en: Morning wave');
    expect(workMd).toContain('en: First wave');
    expect(workMd).toContain('ja: 最初の波');

    // 3. 拒绝多语言映射里的非字符串值
    const badWork = await callTool(server, 45, 'psb_upsert_works_and_collections', {
      works: [{ id: createdWorkId, titleLocalized: { en: 123 } }],
      noCommit: true,
    });
    expect(badWork.isError).toBe(true);
    const badCol = await callTool(server, 46, 'psb_upsert_works_and_collections', {
      collections: [{ id: colId, nameLocalized: { en: false } }],
      noCommit: true,
    });
    expect(badCol.isError).toBe(true);

    // 4. 页面 intro 合并与非字符串拦截
    const pageCreate = await callTool(server, 47, 'psb_manage_pages_and_nav', {
      action: 'create_page',
      kind: 'custom',
      title: '关于海边',
      intro: { 'zh-CN': '中文简介' },
      noCommit: true,
    });
    expect(pageCreate.isError, JSON.stringify(pageCreate.data)).toBe(false);
    const pagesAfterCreate = await readPageDocuments(root);
    const createdPage = pagesAfterCreate.find(
      (p) => p.kind === 'v2' && p.value.title === '关于海边',
    )!;
    expect(createdPage.kind).toBe('v2');

    const pageUpdate = await callTool(server, 48, 'psb_manage_pages_and_nav', {
      action: 'update_page',
      pageId: createdPage.value.id,
      intro: { en: 'English intro' },
      noCommit: true,
    });
    expect(pageUpdate.isError, JSON.stringify(pageUpdate.data)).toBe(false);
    const pagesAfterUpdate = await readPageDocuments(root);
    const updatedPage = pagesAfterUpdate.find((p) => p.value.id === createdPage.value.id)!;
    expect(updatedPage.value.intro).toEqual({ 'zh-CN': '中文简介', en: 'English intro' });

    const badPage = await callTool(server, 49, 'psb_manage_pages_and_nav', {
      action: 'update_page',
      pageId: createdPage.value.id,
      intro: { ja: 42 },
      noCommit: true,
    });
    expect(badPage.isError).toBe(true);
  }, 60_000);

  it('JsonRpcFrameParser 拦截超限 NDJSON 行、超限 Content-Length 头与超限载荷', async () => {
    const { JsonRpcFrameParser } = await import('../../../packages/skill-cli/src/mcp/protocol.js');
    const lineParser = new JsonRpcFrameParser({ maxLineBytes: 32, maxBufferBytes: 128 });
    expect(() => lineParser.push('x'.repeat(40) + '\n')).toThrow(/NDJSON line exceeded/u);

    const headerParser = new JsonRpcFrameParser({ maxHeaderBytes: 32, maxBufferBytes: 128 });
    expect(() => headerParser.push('Content-Length: 10\r\nX-Pad: ' + 'a'.repeat(40))).toThrow(
      /header exceeded/u,
    );

    const bodyParser = new JsonRpcFrameParser({ maxContentLengthBytes: 32, maxBufferBytes: 128 });
    expect(() => bodyParser.push('Content-Length: 64\r\n\r\n')).toThrow(/payload exceeded/u);
  });

  it('B-7: JsonRpcFrameParser 支持 Content-Type 先于 Content-Length（含分片与 LF）并拒绝畸形/冲突 Content-Length 头', () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'ping' });
    const byteLen = Buffer.byteLength(body, 'utf8');

    // 1. Content-Type 在前 + CRLF + 逐块分片
    const parser1 = new JsonRpcFrameParser();
    const rawCrlf = `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${String(byteLen)}\r\n\r\n${body}`;
    const collected: Array<{ readonly raw: string; readonly mode: string }> = [];
    for (let i = 0; i < rawCrlf.length; i += 7) {
      collected.push(...parser1.push(rawCrlf.slice(i, i + 7)));
    }
    expect(collected).toHaveLength(1);
    expect(collected[0]?.mode).toBe('content-length');
    expect(JSON.parse(collected[0]!.raw)).toEqual({ jsonrpc: '2.0', id: 77, method: 'ping' });

    // 2. Content-Type 在前 + LF 分隔
    const parser2 = new JsonRpcFrameParser();
    const rawLf = `Content-Type: application/vscode-jsonrpc; charset=utf-8\nContent-Length: ${String(byteLen)}\n\n${body}`;
    const lfFrames = parser2.push(rawLf);
    expect(lfFrames).toHaveLength(1);
    expect(lfFrames[0]?.mode).toBe('content-length');
    expect(JSON.parse(lfFrames[0]!.raw)).toEqual({ jsonrpc: '2.0', id: 77, method: 'ping' });

    // 3. 尾部垃圾值、冲突重复 Content-Length 与缺失 Content-Length 均显式拒绝
    expect(() => new JsonRpcFrameParser().push(`Content-Length: 10junk\r\n\r\n${body}`)).toThrow(
      /Invalid Content-Length/u,
    );
    expect(() =>
      new JsonRpcFrameParser().push(
        `Content-Length: ${String(byteLen)}\r\nContent-Length: ${String(byteLen + 1)}\r\n\r\n${body}`,
      ),
    ).toThrow(/Conflicting duplicate Content-Length/u);
    expect(() =>
      new JsonRpcFrameParser().push(`Content-Type: application/json\r\n\r\n${body}`),
    ).toThrow(/Missing Content-Length/u);
  });

  it('AMP-08: runMcpStdio 限制待处理队列上限并执行 stdin 暂停/恢复与过载错误响应', async () => {
    const root = await createV2Site('mcp-backpressure');
    const stdin = new PassThrough();
    let pauseCount = 0;
    let resumeCount = 0;
    const origPause = stdin.pause.bind(stdin);
    const origResume = stdin.resume.bind(stdin);
    stdin.pause = () => {
      pauseCount += 1;
      return origPause();
    };
    stdin.resume = () => {
      resumeCount += 1;
      return origResume();
    };

    const outChunks: string[] = [];
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      stdin,
      stdout: (text) => outChunks.push(text),
    });

    const task = runMcpStdio({ root, quiet: true, deps });
    const total = MAX_PENDING_FRAMES + 10;
    const burst =
      Array.from({ length: total }, (_, idx) =>
        JSON.stringify({ jsonrpc: '2.0', id: idx + 1, method: 'ping' }),
      ).join('\n') + '\n';
    stdin.write(burst);
    stdin.end();

    expect(await task).toBe(0);
    const responses = outChunks
      .join('')
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as {
            id: number;
            result?: unknown;
            error?: { code: number; message: string };
          },
      );
    expect(responses).toHaveLength(total);
    const overloaded = responses.filter((r) => r.error?.code === -32000);
    expect(overloaded).toHaveLength(10);
    expect(overloaded[0]?.error?.message).toContain('Server overloaded');
    expect(pauseCount).toBeGreaterThanOrEqual(1);
    expect(resumeCount).toBeGreaterThanOrEqual(2);
  });
});
