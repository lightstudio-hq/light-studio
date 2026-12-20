/**
 * Track 1B `psb mcp --follow-active`、动态指针切换工具（`psb_list_sites` / `psb_switch_site`）
 * 与 `link` / `content` 命令 v2 放行及 v3 退出码 6 契约测试（ADR-0108）。
 *
 * 全程注入 `PSB_USER_POINTER_DIR` 隔离临时目录，绝不触碰宿主机真实用户配置目录。
 */

import { execFile } from 'node:child_process';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ACTIVE_PROJECT_FILE_NAME,
  KNOWN_SITES_FILE_NAME,
  USER_POINTER_DIR_ENV,
  canonicalJson,
  lockFilePath,
  readActiveSitePointer,
  readFrontMatter,
  readKnownSites,
  readProjectDocument,
  upsertKnownSite,
  writeActiveSitePointer,
  writeFrontMatter,
  writeProjectV2,
} from '../../../packages/project-io/src/index.js';
import { COMMAND_OPTIONS, parseInvocation } from '../../../packages/skill-cli/src/args.js';
import {
  createMcpServer,
  main,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import { upgradeDirToV2 } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import {
  MINIMAL_FIXTURE,
  REPO_ROOT,
  copyMinimalFixture,
  freshDir,
  makeDeps,
  removeDir,
} from './helpers.js';

const STYLE_FAMILY_ROOTS = [
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'soft-minimal'),
  join(REPO_ROOT, 'apps', 'site-runtime', 'style-families', 'swiss-editorial'),
];
const RUNTIME_VENDOR_ROOTS = [join(REPO_ROOT, 'apps', 'site-runtime', 'runtime-vendors')];

const HOME_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';
const C_ROOT = '01JD8Q2W3X4Y5Z6A7B8C9DCR01';
const C_SUB = '01JD8Q2W3X4Y5Z6A7B8C9DCS02';
const PAGE_EXTRA = '01JD8Q2W3X4Y5Z6A7B8C9DPG02';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

function git(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolveGit, rejectGit) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'user.name=psb-test',
        '-c',
        'user.email=psb@test.local',
        ...args,
      ],
      { cwd, windowsHide: true },
      (error, stdout) =>
        error === null ? resolveGit(String(stdout)) : rejectGit(new Error(error.message)),
    );
  });
}

async function createNamedV2Site(label: string, siteName: string): Promise<string> {
  const root = await copyMinimalFixture(label);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  const doc = await readProjectDocument(root);
  if (doc.ok && doc.value.kind === 'v2') {
    await writeProjectV2(root, {
      ...doc.value.value,
      site: { ...doc.value.value.site, name: siteName },
    });
  }
  await deriveOriginals(root);
  return root;
}

async function prepareCleanV2Site(label: string): Promise<string> {
  const root = await freshDir(label);
  createdDirs.push(root);
  for (const entry of await readdir(MINIMAL_FIXTURE)) {
    await cp(join(MINIMAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }
  await writeProjectV2(root, {
    schemaVersion: 2,
    site: {
      name: label,
      author: '测试作者',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN'],
      styleFamily: { id: 'legacy', version: '1.0.0', digest: '0'.repeat(64) },
      favicon: null,
      footer: { 'zh-CN': '© 2026' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [{ pageId: HOME_ID, label: { 'zh-CN': '首页' }, order: 0 }],
    addresses: {
      'zh-CN': {
        [WORK_ID]: 'morning',
        [HOME_ID]: 'index',
        [PAGE_EXTRA]: 'about-extra',
      },
    },
  });
  await writeFile(
    join(root, 'content', 'collections.json'),
    canonicalJson([
      { id: C_ROOT, parentId: null, name: '根合集', order: 0, workIds: [WORK_ID] },
      { id: C_SUB, parentId: C_ROOT, name: '目标合集', order: 1, workIds: [] },
    ]),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'pages', `${HOME_ID}.md`),
    writeFrontMatter(
      {
        id: HOME_ID,
        kind: 'home',
        parentId: null,
        title: '首页',
        intro: { 'zh-CN': '首页' },
        inNavigation: true,
        order: 0,
        withdrawn: false,
        layout: { mode: 'blocks', blocks: [], chrome: { navigation: 'auto', footer: 'auto' } },
      },
      '首页正文。\n',
    ),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'pages', `${PAGE_EXTRA}.md`),
    writeFrontMatter(
      {
        id: PAGE_EXTRA,
        kind: 'gallery',
        parentId: null,
        title: '展列副页',
        intro: { 'zh-CN': '副页' },
        inNavigation: false,
        order: 1,
        withdrawn: false,
        layout: { mode: 'blocks', blocks: [], chrome: { navigation: 'auto', footer: 'auto' } },
      },
      '副页正文。\n',
    ),
    'utf8',
  );
  await git(['init', '--quiet'], root);
  await git(['add', '-A'], root);
  await git(['commit', '--quiet', '-m', 'baseline'], root);
  return root;
}

function parseToolJson(result: unknown): Record<string, unknown> {
  const record = result as {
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

describe('args.ts: mcp --follow-active 参数解析', () => {
  it('解析 --follow-active 标志并保持 COMMAND_OPTIONS.mcp 表可查', () => {
    expect(COMMAND_OPTIONS.mcp).toEqual([{ name: 'follow-active', kind: 'flag' }]);

    const withFlag = parseInvocation(['mcp', '--follow-active'], REPO_ROOT);
    expect('invocation' in withFlag && withFlag.invocation?.mcp?.followActive).toBe(true);

    const withoutFlag = parseInvocation(['mcp'], REPO_ROOT);
    expect('invocation' in withoutFlag && withoutFlag.invocation?.mcp?.followActive).toBe(false);

    const dupFlag = parseInvocation(['mcp', '--follow-active', '--follow-active'], REPO_ROOT);
    expect('errorKind' in dupFlag && dupFlag.errorKind).toBe('usage');
  });
});

describe('main.ts -> runMcpStdio --follow-active 动态指针追踪与故障回退', () => {
  it('启动及会话中动态读取 PSB_USER_POINTER_DIR/active-project.json，指针失效时回退 options.root', async () => {
    const pointerDir = await freshDir('mcp-pointer');
    createdDirs.push(pointerDir);
    const siteA = await createNamedV2Site('mcp-fa-a', '站点 Alpha');
    const siteB = await createNamedV2Site('mcp-fa-b', '站点 Beta');
    const siteC = await createNamedV2Site('mcp-fa-c', '站点 Gamma');
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    // 启动前 active-project.json 指向 siteB
    await writeActiveSitePointer(
      { root: siteB, siteName: '站点 Beta', updatedBy: 'studio' },
      { env, now: () => new Date('2026-12-18T08:00:00.000Z') },
    );

    const stdin = new PassThrough();
    const stdoutChunks: string[] = [];
    const seenIds = new Set<number>();
    const waiters = new Map<number, () => void>();
    const waitForId = (targetId: number): Promise<void> => {
      if (seenIds.has(targetId)) {
        return Promise.resolve();
      }
      return new Promise((resolveWait) => {
        waiters.set(targetId, resolveWait);
      });
    };

    const { deps } = makeDeps(siteA, {
      env,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
      stdin,
      stdout: (text) => {
        stdoutChunks.push(text);
        for (const line of text.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const parsed = JSON.parse(trimmed) as { id?: unknown };
            if (typeof parsed.id === 'number') {
              seenIds.add(parsed.id);
              const wake = waiters.get(parsed.id);
              if (wake !== undefined) {
                waiters.delete(parsed.id);
                wake();
              }
            }
          } catch {
            // 等待完整行
          }
        }
      },
    });

    const running = main(['mcp', '--follow-active', '--root', siteA, '--quiet'], deps);

    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`,
    );
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'psb_site_overview', arguments: {} } })}\n`,
    );

    // 等待第 2 条响应落地后再切换 active-project.json 到 siteC
    await waitForId(2);
    await writeActiveSitePointer(
      { root: siteC, siteName: '站点 Gamma', updatedBy: 'studio' },
      { env, now: () => new Date('2026-12-18T08:05:00.000Z') },
    );

    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'psb_site_overview', arguments: {} } })}\n`,
    );

    // 等待第 3 条响应落地后删除 siteC，验证指针失效时安全回退到 options.root（siteA）
    await waitForId(3);
    await rm(siteC, { recursive: true, force: true });

    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'psb_site_overview', arguments: {} } })}\n`,
    );
    stdin.end();

    expect(await running).toBe(0);
    const responses = stdoutChunks
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number; result: unknown });

    expect(responses).toHaveLength(4);
    expect((parseToolJson(responses[1]!.result)['site'] as { name: string }).name).toBe(
      '站点 Beta',
    );
    expect((parseToolJson(responses[2]!.result)['site'] as { name: string }).name).toBe(
      '站点 Gamma',
    );
    expect((parseToolJson(responses[3]!.result)['site'] as { name: string }).name).toBe(
      '站点 Alpha',
    );
  }, 30_000);
});

describe('psb_list_sites 与 psb_switch_site 工具', () => {
  it('tools/list 声明只读/写注解；psb_list_sites 与 psb_switch_site 校验目录并同步用户级指针', async () => {
    const pointerDir = await freshDir('mcp-sites-tool-ptr');
    createdDirs.push(pointerDir);
    const siteA = await createNamedV2Site('mcp-sites-a', '原站 A');
    const siteB = await createNamedV2Site('mcp-sites-b', '新站 B');
    const notASite = await freshDir('mcp-sites-invalid');
    createdDirs.push(notASite);
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    await upsertKnownSite(
      { root: siteA, siteName: '原站 A', schemaVersion: 2 },
      { env, now: () => new Date('2026-12-18T07:00:00.000Z') },
    );

    const { deps } = makeDeps(siteA, {
      env,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root: siteA, quiet: true, deps });

    const listRes = (await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    })) as Extract<JsonRpcResponse, { result: unknown }>;
    const tools = (
      listRes.result as { tools: Array<{ name: string; annotations?: Record<string, unknown> }> }
    ).tools;
    const listSitesTool = tools.find((t) => t.name === 'psb_list_sites');
    const switchSiteTool = tools.find((t) => t.name === 'psb_switch_site');
    expect(listSitesTool?.annotations?.['readOnlyHint']).toBe(true);
    expect(switchSiteTool?.annotations?.['readOnlyHint']).toBe(false);

    const initialList = await callTool(server, 2, 'psb_list_sites', {});
    expect(initialList.isError).toBe(false);
    expect(initialList.data['activeRoot']).toBe(siteA);
    expect(
      (initialList.data['sites'] as Array<{ root: string; exists: boolean }>)[0],
    ).toMatchObject({
      root: resolve(siteA),
      exists: true,
    });

    const badSwitch = await callTool(server, 3, 'psb_switch_site', { root: notASite });
    expect(badSwitch.isError).toBe(true);

    const goodSwitch = await callTool(server, 4, 'psb_switch_site', { root: siteB });
    expect(goodSwitch.isError).toBe(false);
    expect(goodSwitch.data['switched']).toBe(true);
    expect(goodSwitch.data['root']).toBe(resolve(siteB));
    expect(goodSwitch.data['siteName']).toBe('新站 B');
    expect(goodSwitch.data['schemaVersion']).toBe(2);

    // 同一会话内后续 psb_site_overview 自动落到新站 B
    const afterOverview = await callTool(server, 5, 'psb_site_overview', {});
    expect(afterOverview.isError).toBe(false);
    expect((afterOverview.data['site'] as { name: string }).name).toBe('新站 B');

    // 用户级指针已持久化在 pointerDir，而站点目录内没有写入任何指针文件
    const activePointer = await readActiveSitePointer({ env });
    expect(activePointer?.root).toBe(resolve(siteB));
    expect(activePointer?.updatedBy).toBe('mcp');
    const known = await readKnownSites({ env });
    expect(known.sites.map((s) => s.root)).toContain(resolve(siteB));

    const siteBFiles = await readdir(siteB);
    expect(siteBFiles).not.toContain(ACTIVE_PROJECT_FILE_NAME);
    expect(siteBFiles).not.toContain(KNOWN_SITES_FILE_NAME);
  });

  it('持锁会话期间 --follow-active 与 psb_switch_site 锁定当前站点防串站，收尾或外部删锁后恢复跟随', async () => {
    const pointerDir = await freshDir('mcp-pin-pointer');
    createdDirs.push(pointerDir);
    const siteA = await createNamedV2Site('mcp-pin-a', '锁定站 A');
    const siteB = await createNamedV2Site('mcp-pin-b', '目标站 B');
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    await writeActiveSitePointer(
      { root: siteA, siteName: '锁定站 A', updatedBy: 'studio' },
      { env, now: () => new Date('2026-12-20T08:00:00.000Z') },
    );

    const { deps } = makeDeps(siteA, {
      env,
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root: siteA, quiet: true, followActive: true, deps });

    const begun = await callTool(server, 1, 'psb_session_control', {
      action: 'begin',
      clientName: 'pin-agent',
    });
    expect(begun.isError, JSON.stringify(begun.data)).toBe(false);

    // 工作台切到 siteB，但 siteA 仍在持锁会话中，不得串站
    await writeActiveSitePointer(
      { root: siteB, siteName: '目标站 B', updatedBy: 'studio' },
      { env, now: () => new Date('2026-12-20T08:01:00.000Z') },
    );
    const pinnedOverview = await callTool(server, 2, 'psb_site_overview', {});
    expect(pinnedOverview.isError).toBe(false);
    expect((pinnedOverview.data['site'] as { name: string }).name).toBe('锁定站 A');

    const blockedSwitch = await callTool(server, 3, 'psb_switch_site', { root: siteB });
    expect(blockedSwitch.isError).toBe(true);
    expect(String(blockedSwitch.data['error'])).toContain('未结束');

    // 正常 end 解锁后立即跟随到 siteB
    const ended = await callTool(server, 4, 'psb_session_control', { action: 'end' });
    expect(ended.isError, JSON.stringify(ended.data)).toBe(false);
    const afterEndOverview = await callTool(server, 5, 'psb_site_overview', {});
    expect(afterEndOverview.isError).toBe(false);
    expect((afterEndOverview.data['site'] as { name: string }).name).toBe('目标站 B');

    // 在 siteB 上锁后模拟外部强制删锁，应自动清空过期 sessionId 并跟随回 siteA
    const begunB = await callTool(server, 6, 'psb_session_control', {
      action: 'begin',
      clientName: 'pin-agent-b',
    });
    expect(begunB.isError, JSON.stringify(begunB.data)).toBe(false);
    await rm(lockFilePath(siteB), { force: true });
    await writeActiveSitePointer(
      { root: siteA, siteName: '锁定站 A', updatedBy: 'studio' },
      { env, now: () => new Date('2026-12-20T08:02:00.000Z') },
    );
    const afterExternalUnlock = await callTool(server, 7, 'psb_site_overview', {});
    expect(afterExternalUnlock.isError).toBe(false);
    expect((afterExternalUnlock.data['site'] as { name: string }).name).toBe('锁定站 A');
    expect(server.getBoundSessionId()).toBeUndefined();
  });
});

describe('link.ts 与 content.ts v2 放行及 v3 退出码 6', () => {
  it('link set 支持 v2 项目的 work / collection / nav，并拒绝 v2 上的 --page --modules；schemaVersion=3 返回退出码 6', async () => {
    const root = await prepareCleanV2Site('v2-link-set');

    // 1. --work 挪合集
    const workDeps = makeDeps(root);
    const workCode = await main(
      ['link', 'set', '--root', root, '--work', WORK_ID, '--collection', C_SUB, '--no-commit'],
      workDeps.deps,
    );
    expect(workCode, workDeps.out.join('')).toBe(0);
    const colsAfterWork = JSON.parse(
      await readFile(join(root, 'content', 'collections.json'), 'utf8'),
    ) as Array<{ id: string; workIds: string[] }>;
    expect(colsAfterWork.find((c) => c.id === C_SUB)?.workIds).toContain(WORK_ID);

    // 2. --collection 换父（提到最外层）
    const colDeps = makeDeps(root);
    const colCode = await main(
      ['link', 'set', '--root', root, '--collection', C_SUB, '--no-commit'],
      colDeps.deps,
    );
    expect(colCode, colDeps.out.join('')).toBe(0);

    // 3. --nav 设导航槽
    const navDeps = makeDeps(root);
    const navCode = await main(
      ['link', 'set', '--root', root, '--nav', '--page', PAGE_EXTRA, '--slot', '2', '--no-commit'],
      navDeps.deps,
    );
    expect(navCode, navDeps.out.join('')).toBe(0);
    const projectAfterNav = await readProjectDocument(root);
    expect(
      projectAfterNav.ok &&
        projectAfterNav.value.value.navigation.some((n) => n.pageId === PAGE_EXTRA),
    ).toBe(true);

    // 4. 回归：v2 项目执行 link set --page --modules 必须拒绝，绝不写入 v1 modules 字段
    const modulesFile = join(root, 'modules.json');
    await writeFile(
      modulesFile,
      JSON.stringify([
        { source: { mode: 'follow', collectionId: C_ROOT, includeDescendants: false } },
      ]),
      'utf8',
    );
    const pageBefore = await readFile(join(root, 'content', 'pages', `${PAGE_EXTRA}.md`), 'utf8');
    const pageDeps = makeDeps(root);
    const pageCode = await main(
      [
        'link',
        'set',
        '--root',
        root,
        '--page',
        PAGE_EXTRA,
        '--modules',
        modulesFile,
        '--no-commit',
      ],
      pageDeps.deps,
    );
    expect(pageCode).not.toBe(0);
    const pageAfter = await readFile(join(root, 'content', 'pages', `${PAGE_EXTRA}.md`), 'utf8');
    expect(pageAfter).toBe(pageBefore);
    const parsedFront = readFrontMatter(pageAfter) as Record<string, unknown>;
    expect(parsedFront['modules']).toBeUndefined();

    // 5. schemaVersion = 3 返回退出码 6
    const rawProject = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    await writeFile(
      join(root, 'project.json'),
      JSON.stringify({ ...rawProject, schemaVersion: 3 }, null, 2),
      'utf8',
    );
    const v3Deps = makeDeps(root);
    const v3Code = await main(
      ['link', 'set', '--root', root, '--work', WORK_ID, '--collection', C_SUB, '--no-commit'],
      v3Deps.deps,
    );
    expect(v3Code).toBe(6);
    expect(JSON.parse(v3Deps.out.join(''))).toMatchObject({ ok: false, errorKind: 'version' });
  });

  it('content hide / restore / delete 在 v2 项目放行，schemaVersion=3 返回退出码 6', async () => {
    const root = await prepareCleanV2Site('v2-content-v2-v3');

    // v2 hide + restore
    const hideDeps = makeDeps(root);
    expect(
      await main(
        ['content', 'hide', '--root', root, '--type', 'page', '--id', PAGE_EXTRA, '--no-commit'],
        hideDeps.deps,
      ),
    ).toBe(0);
    const restoreDeps = makeDeps(root);
    expect(
      await main(
        ['content', 'restore', '--root', root, '--type', 'page', '--id', PAGE_EXTRA, '--no-commit'],
        restoreDeps.deps,
      ),
    ).toBe(0);

    // v2 work delete（先新建一个未被引用的孤立作品再删除，或直接从 C_ROOT 移出后删）
    const unlinkDeps = makeDeps(root);
    await main(
      ['link', 'set', '--root', root, '--work', WORK_ID, '--collection', C_SUB, '--no-commit'],
      unlinkDeps.deps,
    );
    const delDeps = makeDeps(root);
    expect(
      await main(
        ['content', 'work', 'delete', '--root', root, '--id', WORK_ID, '--no-commit'],
        delDeps.deps,
      ),
    ).toBe(0);

    // schemaVersion=3 返回退出码 6
    const rawProject = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    await writeFile(
      join(root, 'project.json'),
      JSON.stringify({ ...rawProject, schemaVersion: 3 }, null, 2),
      'utf8',
    );

    const v3HideDeps = makeDeps(root);
    const v3HideCode = await main(
      ['content', 'hide', '--root', root, '--type', 'page', '--id', PAGE_EXTRA, '--no-commit'],
      v3HideDeps.deps,
    );
    expect(v3HideCode).toBe(6);
    expect(JSON.parse(v3HideDeps.out.join(''))).toMatchObject({ ok: false, errorKind: 'version' });

    const v3DelDeps = makeDeps(root);
    const v3DelCode = await main(
      ['content', 'collection', 'delete', '--root', root, '--id', C_SUB, '--no-commit'],
      v3DelDeps.deps,
    );
    expect(v3DelCode).toBe(6);
    expect(JSON.parse(v3DelDeps.out.join(''))).toMatchObject({ ok: false, errorKind: 'version' });
  });
});
