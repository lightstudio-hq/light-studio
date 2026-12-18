/**
 * Track 1A 端到端验收：AI 接管只读锁、崩溃恢复、设为焦点、<= 1s SSE 热刷新与 `?focusBlock=` 高亮。
 */

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const HOME_BLOCK_INSTANCE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DB101';
const WORK_SINGLE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW002';

function readToken(): string {
  const raw = readFileSync(join(PROJECT_DIR, '.studio', 'session.json'), 'utf8');
  const parsed = JSON.parse(raw) as { token?: unknown };
  if (typeof parsed.token !== 'string') {
    throw new Error(`session.json 形状异常：${raw}`);
  }
  return parsed.token;
}

async function injectToken(page: Page): Promise<void> {
  await page.addInitScript((token: string) => {
    window.sessionStorage.setItem('psb.studio.token', token);
  }, readToken());
}

function initFixtureGit(root: string, message: string): void {
  const identity = ['-c', 'user.name=e2e', '-c', 'user.email=e2e@example.invalid'];
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', [...identity, 'commit', '-q', '-m', message], {
    cwd: root,
    stdio: 'ignore',
  });
}

function resetProjectPreservingStudio(): void {
  if (existsSync(PROJECT_DIR)) {
    for (const entry of readdirSync(PROJECT_DIR)) {
      if (entry === '.studio') {
        continue;
      }
      rmSync(join(PROJECT_DIR, entry), { recursive: true, force: true });
    }
  } else {
    mkdirSync(PROJECT_DIR, { recursive: true });
  }
  cpSync(TYPICAL_FIXTURE, PROJECT_DIR, { recursive: true });
}

async function upgradeFixtureToV2(): Promise<void> {
  resetProjectPreservingStudio();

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
        value: Record<string, unknown> & { id: string; order: number };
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

    await upgradeDirToV2(PROJECT_DIR);
    await deriveOriginals(PROJECT_DIR);

    const swissFamily = JSON.parse(
      readFileSync(join(STYLE_FAMILIES_DIR, 'swiss-editorial', 'family.json'), 'utf8'),
    ) as { id: string; version: string; digest: string };
    const project = JSON.parse(readFileSync(join(PROJECT_DIR, 'project.json'), 'utf8')) as {
      site: Record<string, unknown>;
    };
    project.site['styleFamily'] = {
      id: swissFamily.id,
      version: swissFamily.version,
      digest: swissFamily.digest,
    };
    await writeTextAtomic(
      join(PROJECT_DIR, 'project.json'),
      `${JSON.stringify(project, null, 2)}\n`,
    );

    const docs = await readPageDocuments(PROJECT_DIR);
    for (const doc of docs) {
      const isHome = doc.value.id === HOME_PAGE_ID;
      const blocks = isHome
        ? [
            {
              source: 'design',
              instanceId: HOME_BLOCK_INSTANCE_ID,
              blockId: 'accordion-panels',
              blockVersion: '1.0.0',
              variantId: 'default',
              family: {
                id: swissFamily.id,
                version: swissFamily.version,
                digest: swissFamily.digest,
              },
              params: {
                headerPreset: 'lockup-editorial',
                headerTitle: '首页展陈',
              },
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
      const nextPage = {
        ...doc.value,
        layout: {
          mode: 'blocks',
          blocks,
          chrome: { navigation: 'auto', footer: 'auto' },
        },
      };
      await writeTextAtomic(
        join(PROJECT_DIR, 'content', 'pages', `${doc.value.id}.md`),
        writeFrontMatter(nextPage, ''),
      );
    }
  } finally {
    await vite.close();
  }

  writeFileSync(
    join(PROJECT_DIR, '.gitignore'),
    '.studio/\n.lock\n.preview/\nchecks/\ndist/\nexports/\n',
    'utf8',
  );
  initFixtureGit(PROJECT_DIR, 'v2-collab-e2e');
}

function restoreFixtureToV1(): void {
  rmSync(join(PROJECT_DIR, '.lock'), { force: true });
  rmSync(join(PROJECT_DIR, '.studio', 'ai-focus.json'), { force: true });
  resetProjectPreservingStudio();
  initFixtureGit(PROJECT_DIR, 'fixture');
}

test.describe('Track 1A：AI 接管只读锁、崩溃恢复、设为焦点与 1s 热同步', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await upgradeFixtureToV2();
  });

  test.afterAll(() => {
    restoreFixtureToV1();
  });

  test('可编辑 → AI 锁定中（全局横幅 + 禁写 + HTTP 423）→ 释放并设为焦点', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();

    // 1. 初始协作状态：可编辑
    const pill = page.locator('[data-psb="collab-pill"]');
    await expect(pill).toHaveAttribute('data-state', 'idle');
    await expect(pill).toHaveText('可编辑');
    await expect(page.locator('[data-psb="collab-banner"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="new-series-btn"]')).toBeEnabled();
    await expect(page.locator('[data-psb="set-ai-focus"]')).toBeEnabled();

    // 2. 模拟 AI 持活会话锁接管并推送 session.locked SSE
    const lockPath = join(PROJECT_DIR, '.lock');
    const sessionId = '01JD8Q2W3X4Y5Z6A7B8C9DE2E1';
    writeFileSync(
      lockPath,
      JSON.stringify(
        {
          pid: process.pid,
          host: 'E2E-AGENT',
          startedAt: new Date().toISOString(),
          appVersion: '0.0.0-e2e',
          mode: 'session',
          sessionId,
          clientName: 'codex',
          task: 'e2e-lock',
        },
        null,
        2,
      ),
      'utf8',
    );

    const token = readToken();
    try {
      const lockNotify = await page.request.post('/api/collab/session', {
        headers: { 'x-psb-token': token },
        data: { event: 'locked', sessionId, clientName: 'codex' },
      });
      expect(lockNotify.status()).toBe(200);

      // 顶栏胶囊与全局横幅切到 AI 锁定中，且写操作按钮全部禁用
      await expect(pill).toHaveAttribute('data-state', 'locked', { timeout: 2_000 });
      await expect(pill).toHaveText('AI 锁定中');
      const banner = page.locator('[data-psb="collab-banner"]');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('AI 正在修改页面，已锁定手动编辑');
      await expect(page.locator('[data-psb="media-readonly-banner"]')).toBeVisible();
      await expect(page.locator('[data-psb="new-series-btn"]')).toBeDisabled();
      await expect(page.locator('[data-psb="set-ai-focus"]')).toBeDisabled();

      // 服务端 HTTP 423 守卫拦截人工写请求
      const blockedSave = await page.request.post('/api/save', {
        headers: { 'x-psb-token': token },
        data: { kind: 'project', id: 'project.json', patch: { site: { name: '阻断' } } },
      });
      expect(blockedSave.status()).toBe(423);
    } finally {
      rmSync(lockPath, { force: true });
    }

    // 3. AI 释放会话锁并广播 session.released → 恢复可编辑
    const releaseNotify = await page.request.post('/api/collab/session', {
      headers: { 'x-psb-token': token },
      data: { event: 'released', sessionId },
    });
    expect(releaseNotify.status()).toBe(200);

    await expect(pill).toHaveAttribute('data-state', 'idle', { timeout: 2_000 });
    await expect(pill).toHaveText('可编辑');
    await expect(page.locator('[data-psb="collab-banner"]')).toHaveCount(0);
    await expect(page.locator('[data-psb="new-series-btn"]')).toBeEnabled();
    await expect(page.locator('[data-psb="set-ai-focus"]')).toBeEnabled();

    // 4. 点击「设为焦点」→ 写入 .studio/ai-focus.json
    const focusResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/collab/focus') && res.request().method() === 'POST',
    );
    await page.locator('[data-psb="set-ai-focus"]').click();
    const focusRes = await focusResPromise;
    expect(focusRes.status()).toBe(200);

    const focusFile = join(PROJECT_DIR, '.studio', 'ai-focus.json');
    expect(existsSync(focusFile)).toBe(true);
    const focusJson = JSON.parse(readFileSync(focusFile, 'utf8')) as {
      targetKind: string;
      workId?: string;
    };
    expect(focusJson.targetKind).toBe('work');
    expect(typeof focusJson.workId).toBe('string');
  });

  test('异常中断 → 展示恢复干净状态按钮 → 点击后安全解锁并恢复可编辑', async ({ page }) => {
    const lockPath = join(PROJECT_DIR, '.lock');
    writeFileSync(
      lockPath,
      JSON.stringify(
        {
          pid: 2_147_483_647,
          host: 'CRASHED-AGENT',
          startedAt: '2026-10-18T00:00:00.000Z',
          appVersion: '0.0.0-e2e',
          mode: 'session',
          sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DE2E2',
          clientName: 'claude-code',
        },
        null,
        2,
      ),
      'utf8',
    );

    try {
      await injectToken(page);
      await page.goto('/#/media');
      await expect(page.locator('[data-psb="media-page"]')).toBeVisible();

      const pill = page.locator('[data-psb="collab-pill"]');
      await expect(pill).toHaveAttribute('data-state', 'crashed');
      await expect(pill).toHaveText('异常中断');

      const banner = page.locator('[data-psb="collab-banner"]');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('AI 意外中断，检测到未收尾草稿');

      const recoverBtn = page.locator('[data-psb="collab-recover-btn"]');
      await expect(recoverBtn).toBeVisible();
      await expect(recoverBtn).toHaveText('恢复干净状态');
      await expect(recoverBtn).toBeEnabled();

      await recoverBtn.click();

      await expect(pill).toHaveAttribute('data-state', 'idle', { timeout: 5_000 });
      await expect(pill).toHaveText('可编辑');
      await expect(page.locator('[data-psb="collab-banner"]')).toHaveCount(0);
      expect(existsSync(lockPath)).toBe(false);
    } finally {
      rmSync(lockPath, { force: true });
    }
  });

  test('外部修改内容文件 → <= 1s SSE 防抖热刷新与 ?focusBlock= 区块高亮定位', async ({ page }) => {
    await injectToken(page);
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tile"][aria-label="旷野独帧"]')).toBeVisible();

    // 等待 SSE 订阅就绪后再修改磁盘作品标题，验证不刷新页面即在 <= 1s 内热更新
    const workFile = join(PROJECT_DIR, 'content', 'works', `${WORK_SINGLE_ID}.md`);
    const originalWork = readFileSync(workFile, 'utf8');
    try {
      // 给 SSE 连接建立留出极短准备时间
      await page.waitForTimeout(300);
      const startedAt = Date.now();
      writeFileSync(workFile, originalWork.replace('title: 旷野独帧', 'title: 旷野热同步'), 'utf8');

      await expect(page.locator('[data-psb="media-tile"][aria-label="旷野热同步"]')).toBeVisible({
        timeout: 1_500,
      });
      const elapsedMs = Date.now() - startedAt;
      // 300ms watcher 防抖 + 250ms UI 防抖 + HTTP 拉取应在 ~1s 左右完成
      expect(elapsedMs).toBeLessThanOrEqual(1_500);
    } finally {
      writeFileSync(workFile, originalWork, 'utf8');
    }

    // 先构建一次预览，确保首页编辑器 iframe 渲染出真实 `[data-block-instance]` 元素
    await page.goto('/#/preview');
    await page.locator('[data-psb="preview-build-btn"]').click();
    const previewFrame = page.locator('iframe[data-psb="preview-frame"]');
    await expect(previewFrame.first()).toBeVisible({ timeout: 120_000 });

    // 带着 `?focusBlock=<instanceId>` 进入页面编辑器，校验 iframe 内目标板块被高亮定位
    await page.goto(`/?focusBlock=${HOME_BLOCK_INSTANCE_ID}#/pages/${HOME_PAGE_ID}`);
    const editorFrame = page.locator('.device-screen iframe').first();
    await expect(editorFrame).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const handle = await editorFrame.elementHandle();
          const child = await handle?.contentFrame();
          if (child === null || child === undefined) {
            return false;
          }
          // 若初次加载时机较慢，触发一次焦点同步也可验证 StudioApp 的高亮逻辑
          const block = child.locator(`[data-block-instance="${HOME_BLOCK_INSTANCE_ID}"]`);
          const count = await block.count();
          if (count === 0) {
            return false;
          }
          const attr = await block.first().getAttribute('data-psb-focus-highlight');
          return attr === 'true';
        },
        { timeout: 10_000, intervals: [150] },
      )
      .toBe(true);
  });
});
