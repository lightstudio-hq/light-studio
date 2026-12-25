/**
 * Track 2C 浏览器 + 真实自托管服务端端到端验收（`PSB_RUNTIME_MODE=server`）：
 *
 * 1. 启动真实 `PSB_RUNTIME_MODE=server` Studio 子进程（同源 `/admin/` + `server-session`）；
 * 2. 站长首次设密登录后进入 `#/ai`：校验隐藏桌面端/命令行/扩展包页签、显示远程三页签
 *    （`AI 指令` / `远程接口` / `连接令牌`），页面与配置片段零宿主路径、零括号、短按钮 <= 8 字、无大段说明墙；
 * 3. 在 UI 签发 Bearer 令牌 → 复制一次性明文 → 列表仅显示前缀 → 独立调用 `POST /api/mcp`
 *    （`tools/list`、`psb_site_overview`、`psb_publish_and_deploy` `action: 'plan'`）；
 * 4. 校验仅凭浏览器 `psb_session` Cookie 调用 `POST /api/mcp` 被拒绝 `401`（附 `WWW-Authenticate: Bearer`）；
 * 5. 在 UI 吊销令牌 → 校验后续 `POST /api/mcp` 立即返回 `401`。
 */

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Locator } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const SETUP_CODE = 'W2C-REMOTE-2026';
const ADMIN_PASS = 'RemoteMcpAdmin!2c';

async function allocateFreePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createNetServer();
    srv.unref();
    srv.once('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      if (address === null || typeof address === 'string') {
        srv.close(() => rejectPort(new Error('无法分配空闲端口')));
        return;
      }
      const { port } = address;
      srv.close((err) => {
        if (err) {
          rejectPort(err);
        } else {
          resolvePort(port);
        }
      });
    });
  });
}

function buildServerUi(outDir: string): void {
  const requireStudio = createRequire(join(STUDIO_DIR, 'package.json'));
  const vitePkg = requireStudio.resolve('vite/package.json');
  const viteBin = join(dirname(vitePkg), 'bin', 'vite.js');
  execFileSync(process.execPath, [viteBin, 'build', '--outDir', outDir], {
    cwd: STUDIO_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PSB_UI_BASE: '/admin/',
    },
    stdio: 'pipe',
  });
}

async function prepareV2Project(projectDir: string): Promise<void> {
  cpSync(TYPICAL_FIXTURE, projectDir, { recursive: true });
  const requireStudio = createRequire(join(STUDIO_DIR, 'package.json'));
  const viteMod = (await import(pathToFileURL(requireStudio.resolve('vite')).href)) as {
    createServer: (config: Record<string, unknown>) => Promise<{
      ssrLoadModule(url: string): Promise<Record<string, unknown>>;
      close(): Promise<void>;
    }>;
  };
  const vite = await viteMod.createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    resolve: { conditions: ['@psb/source', 'node', 'import'] },
    ssr: { resolve: { conditions: ['@psb/source', 'node'] } },
  });
  try {
    const projectIo = await vite.ssrLoadModule('/packages/project-io/src/index.ts');
    const fixtureMod = await vite.ssrLoadModule('/tests/support/block-build-fixture.ts');
    const deriveMod = await vite.ssrLoadModule('/tests/visual/prepare-site.entry.ts');

    const upgradeDirToV2 = fixtureMod['upgradeDirToV2'] as (root: string) => Promise<void>;
    const readPageDocuments = projectIo['readPageDocuments'] as (root: string) => Promise<
      ReadonlyArray<{
        kind: string;
        value: Record<string, unknown> & { id: string };
      }>
    >;
    const writeFrontMatter = projectIo['writeFrontMatter'] as (
      frontmatter: Record<string, unknown>,
      body: string,
    ) => string;
    const writeTextAtomic = projectIo['writeTextAtomic'] as (
      path: string,
      content: string,
    ) => Promise<void>;
    const deriveOriginals = deriveMod['deriveOriginals'] as (root: string) => Promise<void>;

    await upgradeDirToV2(projectDir);
    await deriveOriginals(projectDir);

    const rawFamily = JSON.parse(
      readFileSync(join(STYLE_FAMILIES_DIR, 'swiss-editorial', 'family.json'), 'utf8'),
    ) as { id: string; version: string; digest: string };
    const family = {
      id: rawFamily.id,
      version: rawFamily.version,
      digest: rawFamily.digest,
    };
    const project = JSON.parse(readFileSync(join(projectDir, 'project.json'), 'utf8')) as {
      site: Record<string, unknown>;
    };
    project.site['styleFamily'] = family;
    await writeTextAtomic(
      join(projectDir, 'project.json'),
      `${JSON.stringify(project, null, 2)}\n`,
    );

    const docs = await readPageDocuments(projectDir);
    for (const doc of docs) {
      const blocks =
        doc.value.id === HOME_PAGE_ID
          ? [
              {
                source: 'design',
                instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DW2C1',
                blockId: 'accordion-panels',
                blockVersion: '1.0.0',
                variantId: 'default',
                family,
                params: {},
                bindings: {
                  works: {
                    type: 'collection',
                    collectionId: ROOT_COLLECTION_ID,
                    includeDescendants: true,
                    selection: 'all',
                  },
                },
              },
            ]
          : [];
      await writeTextAtomic(
        join(projectDir, 'content', 'pages', `${doc.value.id}.md`),
        writeFrontMatter(
          {
            ...doc.value,
            layout: {
              mode: 'blocks',
              blocks,
              chrome: { navigation: 'auto', footer: 'auto' },
            },
          },
          '',
        ),
      );
    }
  } finally {
    await vite.close();
  }

  writeFileSync(
    join(projectDir, '.gitignore'),
    '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
    'utf8',
  );
  const gitIdentity = ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid'];
  execFileSync('git', ['init', '-q'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', [...gitIdentity, 'add', '-A'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', [...gitIdentity, 'commit', '-q', '-m', 'w2c-e2e-init'], {
    cwd: projectDir,
    stdio: 'ignore',
  });
}

async function waitForServerReady(
  serverUrl: string,
  child: ChildProcess,
  getLogs: () => string,
): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Studio server exited early with code ${String(child.exitCode)}\n${getLogs()}`,
      );
    }
    try {
      const res = await fetch(`${serverUrl}/api/auth/status`);
      if (res.status === 200) {
        return;
      }
    } catch {
      // 等待监听就绪。
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`等待 ${serverUrl} 启动超时\n${getLogs()}`);
}

async function assertCleanRemoteAiUi(
  container: Locator,
  forbiddenHostFragments: readonly string[],
): Promise<void> {
  const audit = await container.evaluate((el, forbidden) => {
    const visibleButtons = Array.from(el.querySelectorAll('button')).filter((btn) => {
      const style = window.getComputedStyle(btn);
      return style.display !== 'none' && style.visibility !== 'hidden';
    });

    const longCjkButtons = visibleButtons
      .map((btn) => (btn.textContent ?? '').trim())
      .filter((text) => (text.match(/[\u4e00-\u9fff]/gu) ?? []).length > 8);

    const longActionButtons = visibleButtons
      .filter((btn) => {
        const psb = btn.getAttribute('data-psb') ?? '';
        return !psb.startsWith('ai-tab-') && !psb.startsWith('ai-tier-');
      })
      .map((btn) => (btn.textContent ?? '').trim())
      .filter((text) => text.length > 8);

    const visibleText = (el as HTMLElement).innerText ?? '';
    const hasParentheses = /[()（）]/u.test(visibleText);

    const proseNodes = Array.from(el.querySelectorAll('p, .psb-ai-guide-line, .psb-ai-notice'))
      .map((node) => (node.textContent ?? '').trim())
      .filter((text) => text.length > 120);

    const hostPattern =
      /(?:[A-Za-z]:\\|\/(?:Users|home|var|tmp|etc|opt|srv|root)\/|psb mcp --root|--follow-active)/u;
    const matchedHostPattern = hostPattern.exec(visibleText)?.[0] ?? null;
    const matchedForbidden = forbidden.find((fragment) =>
      visibleText.toLowerCase().includes(fragment.toLowerCase()),
    );

    return {
      longCjkButtons,
      longActionButtons,
      hasParentheses,
      proseNodes,
      matchedHostPattern,
      matchedForbidden: matchedForbidden ?? null,
    };
  }, forbiddenHostFragments);

  expect(audit.hasParentheses, JSON.stringify(audit)).toBe(false);
  expect(audit.longCjkButtons, JSON.stringify(audit)).toEqual([]);
  expect(audit.longActionButtons, JSON.stringify(audit)).toEqual([]);
  expect(audit.proseNodes, JSON.stringify(audit)).toEqual([]);
  expect(audit.matchedHostPattern, JSON.stringify(audit)).toBeNull();
  expect(audit.matchedForbidden, JSON.stringify(audit)).toBeNull();
}

test.describe('Track 2C 真实自托管服务器远程 MCP 与部署规划 E2E', () => {
  test.describe.configure({ mode: 'serial' });

  let tmpRoot = '';
  let projectDir = '';
  let uiDir = '';
  let serverPort = 0;
  let serverUrl = '';
  let serverProc: ChildProcess | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    tmpRoot = mkdtempSync(join(tmpdir(), 'psb-w2c-e2e-'));
    projectDir = join(tmpRoot, 'site');
    uiDir = join(tmpRoot, 'ui-dist');

    await prepareV2Project(projectDir);
    buildServerUi(uiDir);
    serverPort = await allocateFreePort();
    serverUrl = `http://127.0.0.1:${String(serverPort)}`;

    serverProc = spawn(
      process.execPath,
      [
        join(STUDIO_DIR, 'scripts', 'serve.mjs'),
        '--project',
        projectDir,
        '--port',
        String(serverPort),
        '--ui-dir',
        uiDir,
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          PSB_RUNTIME_MODE: 'server',
          PSB_AUTH_MODE: 'server-session',
          PSB_UI_BASE: '/admin/',
          PSB_ADMIN_ORIGIN: serverUrl,
          PSB_SETUP_CODE: SETUP_CODE,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    const logs: string[] = [];
    serverProc.stdout?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
    serverProc.stderr?.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));

    await waitForServerReady(serverUrl, serverProc, () => logs.join(''));
  });

  test.afterAll(async () => {
    if (serverProc !== null && serverProc.exitCode === null) {
      serverProc.kill();
      await new Promise((r) => setTimeout(r, 500));
    }
    if (tmpRoot !== '') {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('管理员登录 → #/ai 远程界面零路径泄露 → 签发/复制令牌 → POST /api/mcp 与 plan → 拒绝 Cookie 单独直连 → 吊销失效', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. 管理员首次设密登录
    await page.goto(`${serverUrl}/admin/`);
    await expect(page.locator('[data-psb="auth-setup-gate"]')).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-psb="auth-setup-code"]').fill(SETUP_CODE);
    await page.locator('[data-psb="auth-setup-password"]').fill(ADMIN_PASS);
    await page.locator('[data-psb="auth-setup-confirm"]').fill(ADMIN_PASS);
    await page.locator('[data-psb="auth-setup-submit"]').click();

    await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible({ timeout: 30_000 });

    // 2. 导航至 #/ai 并校验页签裁剪、零路径、零括号、短按钮与无说明墙
    await page.locator('.psb-nav-item[href="#/ai"]').click();
    const aiHub = page.locator('[data-psb="ai-hub-page"]');
    await expect(aiHub).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-psb="ai-hub-server-notice"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="ai-wizard-guide"]')).toContainText('远程 AI');

    await expect(page.locator('[data-psb="ai-wizard-tab-desktop"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="ai-wizard-tab-cli"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="ai-wizard-tab-bundle"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="ai-probe-btn"]')).toHaveCount(0);

    const tabPrompt = page.locator('[data-psb="ai-wizard-tab-prompt"]');
    const tabRemote = page.locator('[data-psb="ai-wizard-tab-remote"]');
    const tabTokens = page.locator('[data-psb="ai-wizard-tab-tokens"]');
    await expect(tabPrompt).toHaveText('AI 指令');
    await expect(tabRemote).toHaveText('远程接口');
    await expect(tabTokens).toHaveText('访问令牌');

    const forbiddenFragments = [tmpRoot, projectDir, uiDir, 'psb-w2c-e2e-'];
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText(
      `${serverUrl}/api/mcp`,
    );
    await assertCleanRemoteAiUi(aiHub, forbiddenFragments);

    // 切换到「远程接口」页签检查远程 JSON/TOML 配置片段与零路径泄露
    await tabRemote.click();
    await expect(page.locator('[data-psb="ai-remote-endpoint"]')).toHaveText(
      `${serverUrl}/api/mcp`,
    );
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText(
      `${serverUrl}/api/mcp`,
    );
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText(
      'Bearer <MCP_TOKEN>',
    );
    await assertCleanRemoteAiUi(aiHub, forbiddenFragments);

    // 3. 切换到「连接令牌」签发令牌、复制一次明文、列表仅展示前缀
    await tabTokens.click();
    await expect(page.locator('[data-psb="ai-token-empty"]')).toBeVisible();
    await assertCleanRemoteAiUi(aiHub, forbiddenFragments);

    await page.locator('[data-psb="ai-token-label-input"]').fill('Cursor');
    await page.locator('[data-psb="ai-issue-token-btn"]').click();

    const onceBox = page.locator('[data-psb="ai-token-once"]');
    await expect(onceBox).toBeVisible({ timeout: 10_000 });
    const plaintextEl = page.locator('[data-psb="ai-token-plaintext"]');
    const plaintextToken = (await plaintextEl.innerText()).trim();
    expect(plaintextToken).toMatch(/^psb_mcp_[0-9a-f]{32}$/u);

    const copyBtn = page.locator('[data-psb="ai-copy-token-btn"]');
    await copyBtn.click();
    await expect(copyBtn).toHaveText('已复制');

    const tokenList = page.locator('[data-psb="ai-token-list"]');
    await expect(tokenList).toContainText('Cursor');
    await expect(tokenList).toContainText(`前缀 ${plaintextToken.slice(0, 12)}`);
    await expect(tokenList).toContainText('有效');
    expect(await tokenList.innerText()).not.toContain(plaintextToken);
    await assertCleanRemoteAiUi(aiHub, forbiddenFragments);

    // 4. 使用签发的 Bearer 令牌无 Cookie 调用 POST /api/mcp（tools/list、psb_site_overview、psb_publish_and_deploy plan）
    const toolsRes = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(toolsJson.result.tools.map((t) => t.name)).toContain('psb_publish_and_deploy');

    const overviewRes = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'psb_site_overview', arguments: {} },
      }),
    });
    expect(overviewRes.status).toBe(200);
    const overviewRpc = (await overviewRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(overviewRpc.result.isError).toBe(false);
    const overviewData = JSON.parse(overviewRpc.result.content[0]!.text) as Record<string, unknown>;
    expect(overviewData['root']).toBe('.');
    expect(JSON.stringify(overviewData)).not.toContain(projectDir);

    const planRes = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'psb_publish_and_deploy',
          arguments: { action: 'plan', platform: 'cloudflare-pages' },
        },
      }),
    });
    expect(planRes.status).toBe(200);
    const planRpc = (await planRes.json()) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    expect(planRpc.result.isError).toBe(false);
    const planData = JSON.parse(planRpc.result.content[0]!.text) as Record<string, unknown>;
    expect(planData).toMatchObject({
      ok: true,
      action: 'plan',
      built: false,
      reason: 'dist-missing',
      platform: 'cloudflare-pages',
    });

    // 5. 浏览器仅携带 psb_session Cookie（无 Bearer）请求 POST /api/mcp 必须被拒绝 401
    const browserCookieCheck = await page.evaluate(async () => {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/list' }),
      });
      return {
        status: res.status,
        wwwAuth: res.headers.get('www-authenticate'),
        body: (await res.json()) as Record<string, unknown>,
      };
    });
    expect(browserCookieCheck.status).toBe(401);
    expect(browserCookieCheck.wwwAuth).toBe('Bearer');
    expect(browserCookieCheck.body).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      reason: 'mcp-token',
    });

    // 6. 验证远程会话锁：begin -> 工作台实时展示「解除远程锁定」-> 省略 sessionId 调 end 自动消失
    //    -> 再次 begin 并吊销令牌 -> 管理员点击「解除远程锁定」清锁恢复可编辑
    const initRemote = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          clientInfo: { name: 'e2e-remote', version: '1.0' },
        },
      }),
    });
    expect(initRemote.status).toBe(200);
    const mcpSessionId = initRemote.headers.get('mcp-session-id') ?? '';
    expect(mcpSessionId.length).toBeGreaterThan(0);

    const beginRemote = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
        'mcp-session-id': mcpSessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'begin', clientName: 'e2e-remote' },
        },
      }),
    });
    expect(beginRemote.status).toBe(200);
    const beginRemoteRpc = (await beginRemote.json()) as { result: { isError?: boolean } };
    expect(beginRemoteRpc.result.isError).toBe(false);

    const pill = page.locator('[data-psb="collab-pill"]');
    const recoverBtn = page.locator('[data-psb="collab-recover-btn"]');
    await expect(pill).toHaveText('AI 锁定中', { timeout: 5_000 });
    await expect(recoverBtn).toBeVisible({ timeout: 5_000 });
    await expect(recoverBtn).toHaveText('解除远程锁定');
    await expect(recoverBtn).toBeEnabled();

    // 省略 sessionId 调 end 自动收尾释放
    const endRemote = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
        'mcp-session-id': mcpSessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'psb_session_control', arguments: { action: 'end' } },
      }),
    });
    expect(endRemote.status).toBe(200);
    const endRemoteRpc = (await endRemote.json()) as {
      result: { isError?: boolean; content?: Array<{ text?: string }> };
    };
    expect(endRemoteRpc.result.isError, JSON.stringify(endRemoteRpc.result)).toBe(false);
    await expect(pill).toHaveCount(0, { timeout: 5_000 });

    // 再次远程 begin 后吊销令牌，管理员在 UI 点击「解除远程锁定」
    const beginRemote2 = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
        'mcp-session-id': mcpSessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'psb_session_control',
          arguments: { action: 'begin', clientName: 'e2e-remote' },
        },
      }),
    });
    expect(beginRemote2.status).toBe(200);
    await expect(recoverBtn).toBeVisible({ timeout: 5_000 });

    // 7. 在 UI 吊销令牌 → 验证后续 POST /api/mcp 立即返回 401，但 .lock 仍留存并可由人工点击解除
    const revokeBtn = page.locator('[data-psb^="ai-revoke-token-"]').first();
    await expect(revokeBtn).toHaveText('吊销');
    await revokeBtn.click();
    await expect(tokenList).toContainText('已吊销');
    await expect(page.locator('[data-psb^="ai-revoke-token-"]')).toHaveCount(0);

    const afterRevokeRes = await fetch(`${serverUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${plaintextToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' }),
    });
    expect(afterRevokeRes.status).toBe(401);
    expect(afterRevokeRes.headers.get('www-authenticate')).toBe('Bearer');

    await expect(recoverBtn).toBeVisible();
    await expect(recoverBtn).toBeEnabled();
    await recoverBtn.click();
    const confirmDialog = page.locator('[data-psb="confirm-dialog"]');
    await expect(confirmDialog).toBeVisible({ timeout: 5_000 });
    await confirmDialog.locator('[data-psb="confirm-dialog-confirm"]').click();
    await expect(pill).toHaveCount(0, { timeout: 5_000 });
    await expect(page.locator('[data-psb="collab-banner"]')).toHaveCount(0);

    // 8. 验证远程调用日志面板展示真实调用，且「仅异常」筛选仅保留异常记录，界面维持简洁无括号
    const auditPanel = page.locator('[data-psb="ai-hub-audit"]');
    await expect(auditPanel).toBeVisible();
    await page.locator('[data-psb="ai-audit-refresh-btn"]').click();
    const auditRows = page.locator('[data-psb="ai-audit-row"]');
    await expect(auditRows.first()).toBeVisible({ timeout: 5_000 });
    await expect(auditPanel).toContainText('psb_site_overview');
    await expect(auditPanel).toContainText('访问令牌无效');

    await page.locator('[data-psb="ai-audit-filter-blocked"]').click();
    await expect(auditPanel).toContainText('访问令牌无效', { timeout: 5_000 });
    await expect(auditPanel).not.toContainText('psb_site_overview');

    await assertCleanRemoteAiUi(aiHub, forbiddenFragments);
  });
});
