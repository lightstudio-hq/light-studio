/**
 * Track 1A 单元测试：AI 会话接管生命周期（`session-lifecycle.ts`）、`commands/session.ts` 与
 * `psb_session_control` MCP 工具。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { gitInit, runGit } from '../../../packages/git-service/src/index.js';
import {
  lockFilePath,
  readAiFocus,
  readLockInfo,
  writeTextAtomic,
} from '../../../packages/project-io/src/index.js';
import {
  createMcpServer,
  main,
  MCP_TOOLS,
  type JsonRpcResponse,
} from '../../../packages/skill-cli/src/index.js';
import {
  beginAiSession,
  finishAiSession,
  preTakeoverCleanup,
} from '../../../packages/skill-cli/src/session-lifecycle.js';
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

async function setupV2GitSite(name: string): Promise<string> {
  const root = await copyMinimalFixture(name);
  createdDirs.push(root);
  await upgradeDirToV2(root);
  await deriveOriginals(root);
  await writeFile(
    join(root, '.gitignore'),
    '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
    'utf8',
  );
  const initRes = await gitInit(root);
  expect(initRes.ok).toBe(true);
  const addAll = await runGit(root, ['add', '-A']);
  expect(addAll.exitCode).toBe(0);
  const commit = await runGit(root, [
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '-q',
    '-m',
    'init v2 site',
  ]);
  expect(commit.exitCode).toBe(0);
  return root;
}

async function gitHeadMessage(root: string): Promise<string> {
  const res = await runGit(root, ['log', '-1', '--pretty=%s']);
  expect(res.exitCode).toBe(0);
  return res.stdout.trim();
}

async function gitCommitCount(root: string): Promise<number> {
  const res = await runGit(root, ['rev-list', '--count', 'HEAD']);
  expect(res.exitCode).toBe(0);
  return Number(res.stdout.trim());
}

async function callSessionTool(
  server: ReturnType<typeof createMcpServer>,
  id: number,
  args: Record<string, unknown>,
): Promise<{ readonly isError: boolean; readonly data: Record<string, unknown> }> {
  const response = (await server.handleRequest({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name: 'psb_session_control', arguments: args },
  })) as Extract<JsonRpcResponse, { result: unknown }>;
  const result = response.result as {
    readonly isError?: boolean;
    readonly content: readonly { readonly type: string; readonly text: string }[];
  };
  return {
    isError: result.isError === true,
    data: JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>,
  };
}

describe('preTakeoverCleanup / beginAiSession / finishAiSession 生命周期', () => {
  it('接管前自动提交人类脏改动为确定性检查点并忽略 .studio/.lock', async () => {
    const root = await setupV2GitSite('lifecycle-pre-cleanup');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    // 写入内部文件（不应触发交接提交）+ 一处真实内容改动
    await mkdir(join(root, '.studio'), { recursive: true });
    await writeFile(join(root, '.studio', 'ai-focus.json'), '{"version":1}', 'utf8');

    const workPath = join(root, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9D0E2G.md');
    const originalWork = await readFile(workPath, 'utf8');
    await writeFile(workPath, `${originalWork}\n人类补充说明。\n`, 'utf8');

    const beforeCommits = await gitCommitCount(root);
    const begun = await beginAiSession(root, {
      clientName: 'codex',
      task: 'update-copy',
      sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS001',
      deps,
    });
    expect(begun.ok).toBe(true);
    if (!begun.ok) return;

    expect(begun.value.preTakeoverCommitId).not.toBeNull();
    expect(begun.value.committedPaths).toEqual(['content/works/01JD8Q2W3X4Y5Z6A7B8C9D0E2G.md']);
    expect(await gitCommitCount(root)).toBe(beforeCommits + 1);
    expect(await gitHeadMessage(root)).toBe('psb session: human: pre-ai handoff checkpoint');

    const lock = await readLockInfo(root);
    expect(lock.ok).toBe(true);
    if (!lock.ok) return;
    expect(lock.value).toMatchObject({
      mode: 'session',
      sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS001',
      clientName: 'codex',
      task: 'update-copy',
    });

    // 工作区干净时再次 preTakeoverCleanup 不额外提交
    const noopCleanup = await preTakeoverCleanup(root, deps);
    expect(noopCleanup).toEqual({
      ok: true,
      value: { committed: false, commitId: null, committedPaths: [] },
    });
  });

  it('存在 .drafts/ 未清理草稿时拒绝接管且不写入 .lock', async () => {
    const root = await setupV2GitSite('lifecycle-drafts-block');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    await mkdir(join(root, '.drafts'), { recursive: true });
    await writeFile(join(root, '.drafts', 'pending.json'), '{}', 'utf8');

    const begun = await beginAiSession(root, { clientName: 'cursor', deps });
    expect(begun.ok).toBe(false);
    if (begun.ok) return;
    expect(begun.failure.errorKind).toBe('precondition');
    expect(existsSync(lockFilePath(root))).toBe(false);
  });

  it('存在未解决 Git 合并冲突时拒绝接管且不写入 .lock', async () => {
    const root = await setupV2GitSite('lifecycle-conflict-block');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    const branchOut = await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const baseBranch = branchOut.stdout.trim();
    const conflictFile = join(root, 'README-conflict.txt');

    await writeFile(conflictFile, 'base\n', 'utf8');
    await runGit(root, ['add', 'README-conflict.txt']);
    await runGit(root, [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-q',
      '-m',
      'add base file',
    ]);

    await runGit(root, ['checkout', '-q', '-b', 'side']);
    await writeFile(conflictFile, 'side-edit\n', 'utf8');
    await runGit(root, [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-q',
      '-am',
      'side change',
    ]);

    await runGit(root, ['checkout', '-q', baseBranch]);
    await writeFile(conflictFile, 'main-edit\n', 'utf8');
    await runGit(root, [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-q',
      '-am',
      'main change',
    ]);

    const mergeRes = await runGit(root, [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.invalid',
      'merge',
      'side',
    ]);
    expect(mergeRes.exitCode).not.toBe(0);

    const cleanup = await preTakeoverCleanup(root, deps);
    expect(cleanup.ok).toBe(false);
    if (cleanup.ok) return;
    expect(cleanup.failure.errorKind).toBe('precondition');
    expect(existsSync(lockFilePath(root))).toBe(false);
  });

  it('finishAiSession 在阻塞错误时拒绝解锁；修复后提交 AI 改动并释放 .lock', async () => {
    const root = await setupV2GitSite('lifecycle-finish');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    const sessionId = '01JD8Q2W3X4Y5Z6A7B8C9DS002';
    const begun = await beginAiSession(root, {
      clientName: 'claude-code',
      sessionId,
      deps,
    });
    expect(begun.ok).toBe(true);

    // 破坏作品 frontmatter（引用不存在的 assetId）以触发阻塞性校验错误
    const workPath = join(root, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9D0E2G.md');
    const validWork = await readFile(workPath, 'utf8');
    await writeFile(
      workPath,
      validWork.replace('01JD8Q2W3X4Y5Z6A7B8C9D0E1F', '01JD8Q2W3X4Y5Z6A7B8C9D9999'),
      'utf8',
    );

    // 错误 sessionId 必须被拒
    const wrongSession = await finishAiSession(root, { sessionId: 'WRONG-ID', deps });
    expect(wrongSession.ok).toBe(false);
    if (!wrongSession.ok) {
      expect(wrongSession.failure.errorKind).toBe('locked');
    }
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 正确 sessionId 但存在阻塞诊断：绝不释放 .lock
    const blockedEnd = await finishAiSession(root, { sessionId, deps });
    expect(blockedEnd.ok).toBe(false);
    if (!blockedEnd.ok) {
      expect(blockedEnd.failure.errorKind).toBe('diagnostics');
    }
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 修复为合法修改后再次收尾：提交规范 commit 并删除 .lock
    await writeFile(workPath, `${validWork}\nAI 收尾补充说明。\n`, 'utf8');
    const finished = await finishAiSession(root, { sessionId, deps });
    expect(finished.ok).toBe(true);
    if (!finished.ok) return;
    expect(finished.value.removed).toBe(true);
    expect(finished.value.checkPassed).toBe(true);
    expect(finished.value.commitId).not.toBeNull();
    expect(existsSync(lockFilePath(root))).toBe(false);
    const headMsg = await gitHeadMessage(root);
    expect(headMsg).toMatch(/^psb session: /);
    expect(headMsg).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });
});

describe('commands/session.ts 与 psb_session_control MCP 工具', () => {
  it('CLI `psb session end --session <id>` 接入 finishAiSession 且保留 force-unlock 契约', async () => {
    const root = await setupV2GitSite('cli-session-end');
    const { deps, out } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });

    expect(await main(['session', 'begin', '--root', root], deps)).toBe(0);
    const beginEnv = JSON.parse(out.splice(0).join('')) as {
      ok: boolean;
      value: { sessionId: string };
    };
    const sid = beginEnv.value.sessionId;

    // 阻塞错误时 CLI session end 返回退出码 1 且不释放锁
    const workPath = join(root, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9D0E2G.md');
    const originalWork = await readFile(workPath, 'utf8');
    await writeFile(
      workPath,
      originalWork.replace('01JD8Q2W3X4Y5Z6A7B8C9D0E1F', '01JD8Q2W3X4Y5Z6A7B8C9D9999'),
      'utf8',
    );
    expect(await main(['session', 'end', '--root', root, '--session', sid], deps)).toBe(1);
    out.splice(0);
    expect(existsSync(lockFilePath(root))).toBe(true);

    // 恢复并做合法修改后再次 session end：退出码 0，提交并解锁
    await writeFile(workPath, `${originalWork}\nCLI 收尾补充。\n`, 'utf8');
    expect(await main(['session', 'end', '--root', root, '--session', sid], deps)).toBe(0);
    const endEnv = JSON.parse(out.splice(0).join('')) as {
      ok: boolean;
      value: { removed: boolean; commitId?: string };
    };
    expect(endEnv.ok).toBe(true);
    expect(endEnv.value.removed).toBe(true);
    expect(typeof endEnv.value.commitId).toBe('string');
    expect(existsSync(lockFilePath(root))).toBe(false);

    // force-unlock --ack-i-checked 保留原有契约（含坏锁）
    await writeTextAtomic(lockFilePath(root), '{ bad-lock');
    expect(await main(['session', 'force-unlock', '--root', root], deps)).toBe(2);
    out.splice(0);
    expect(await main(['session', 'force-unlock', '--root', root, '--ack-i-checked'], deps)).toBe(
      0,
    );
    const forceEnv = JSON.parse(out.splice(0).join('')) as {
      ok: boolean;
      value: { removed: boolean; contents: string };
    };
    expect(forceEnv.value.removed).toBe(true);
    expect(forceEnv.value.contents).toBe('{ bad-lock');
    expect(existsSync(lockFilePath(root))).toBe(false);
  });

  it('psb_session_control 工具声明准确 Annotations 并走通 begin / status / set_focus / get_focus / end / force_unlock', async () => {
    const toolDef = MCP_TOOLS.find((t) => t.name === 'psb_session_control');
    expect(toolDef).toBeDefined();
    expect(toolDef?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });

    const root = await setupV2GitSite('mcp-session-control');
    const { deps } = makeDeps(root, {
      productionStyleFamilyRoots: STYLE_FAMILY_ROOTS,
      runtimeVendorRoots: RUNTIME_VENDOR_ROOTS,
    });
    const server = createMcpServer({ root, quiet: true, deps });

    // 1. set_focus & get_focus
    const setFocusRes = await callSessionTool(server, 1, {
      action: 'set_focus',
      targetKind: 'block',
      pageId: '01JD8Q2W3X4Y5Z6A7B8C9D0E3H',
      blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB101',
      label: '焦点区块',
    });
    expect(setFocusRes.isError).toBe(false);
    expect(await readAiFocus(root)).toMatchObject({
      targetKind: 'block',
      blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB101',
    });

    const getFocusRes = await callSessionTool(server, 2, { action: 'get_focus' });
    expect(getFocusRes.isError).toBe(false);
    expect(getFocusRes.data['stale']).toBe(false);
    expect(getFocusRes.data['focus']).toMatchObject({ label: '焦点区块' });

    // 2. begin（带 clientName 与未提交人类改动）
    const workPath = join(root, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9D0E2G.md');
    const originalWork = await readFile(workPath, 'utf8');
    await writeFile(workPath, `${originalWork}\nMCP 前人类编辑。\n`, 'utf8');

    const beginRes = await callSessionTool(server, 3, {
      action: 'begin',
      clientName: 'cursor',
      task: 'edit-home',
    });
    expect(beginRes.isError).toBe(false);
    const sid = beginRes.data['sessionId'] as string;
    expect(typeof sid).toBe('string');
    expect(await gitHeadMessage(root)).toBe('psb session: human: pre-ai handoff checkpoint');

    // 3. status
    const statusRes = await callSessionTool(server, 4, { action: 'status' });
    expect(statusRes.isError).toBe(false);
    expect(statusRes.data['pidAlive']).toBe(true);
    expect(statusRes.data['safeToForceUnlock']).toBe(false);
    expect(statusRes.data['lock']).toMatchObject({
      mode: 'session',
      sessionId: sid,
      clientName: 'cursor',
    });

    // 4. force_unlock 对存活进程拒绝，对已死进程需 confirm: true 才放行
    const liveForceRes = await callSessionTool(server, 5, {
      action: 'force_unlock',
      confirm: true,
    });
    expect(liveForceRes.isError).toBe(true);

    // 5. end 成功收尾并删锁
    const endRes = await callSessionTool(server, 6, {
      action: 'end',
      sessionId: sid,
      summary: 'ai: finished home update',
    });
    expect(endRes.isError).toBe(false);
    expect(endRes.data['removed']).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(false);

    // 6. 模拟崩溃锁（死 PID）→ force_unlock 未传 confirm 拒，传 confirm: true 清锁
    await writeTextAtomic(
      lockFilePath(root),
      JSON.stringify({
        pid: 2_147_483_647,
        host: 'crashed-host',
        startedAt: '2026-10-18T00:00:00.000Z',
        appVersion: '0.0.0-test',
        mode: 'session',
        sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DS999',
        clientName: 'windsurf',
      }),
    );

    const noConfirmRes = await callSessionTool(server, 7, { action: 'force_unlock' });
    expect(noConfirmRes.isError).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(true);

    const forceOkRes = await callSessionTool(server, 8, {
      action: 'force_unlock',
      confirm: true,
    });
    expect(forceOkRes.isError).toBe(false);
    expect(forceOkRes.data['removed']).toBe(true);
    expect(existsSync(lockFilePath(root))).toBe(false);
  });
});
