/**
 * Wave 1-Merge 跨轨集成端到端验收（Tracks 1A / 1B / 1C / 1D / 1E）：
 *
 * 1. 打开 `#/ai`：校验默认 `AI 指令` 页签、`复制接入指令`、安全档位切换（`分级把关` / `tiered`）、
 *    `检测连通`、摄影品味档案（`POST /api/ai/taste` 保存与刷新持久化）、零括号与短按钮文案纪律，
 *    并在工作区外截图目录留档 `ai-hub-page.png`。
 * 2. 打开首页编辑器 `#/pages/<homeId>` 并触发 AI 会话接管（`session.locked`）：
 *    校验顶栏 `AI 锁定中` 胶囊、全局横幅、编辑器只读锁与服务端 HTTP 423 拦截。
 * 3. 写入多条目 AI 提案并释放锁（`session.released`）：
 *    退出编辑器回到主导航，校验侧边栏 `提案箱` 待审角标出现，打开 `ProposalsDrawer`，
 *    校验 `卷帘` / `并排` 对比模式、`桌面` / `手机` 视口切换、零括号与短按钮文案纪律，
 *    分别留档 `proposals-drawer-wipe.png` 与 `proposals-drawer-split.png`。
 * 4. 选择性采纳第 1 条（取消勾选第 2 条主题条目）：
 *    校验未勾选项未落盘、已勾选项已生效；校验 `<= 1s` SSE 热刷新与 `?focusBlock=` 区块高亮定位。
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

import { expect, test, type Locator, type Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const STUDIO_DIR = join(REPO_ROOT, 'apps', 'studio');
const TYPICAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const STYLE_FAMILIES_DIR = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');

const SCREENSHOT_DIR =
  process.env['PSB_W1_SCREENSHOT_DIR']?.trim() ||
  join(REPO_ROOT, 'tests', '.tmp', 'wave1-collab-screenshots');

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const ROOT_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const HOME_BLOCK_INSTANCE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DB101';
const WORK_SINGLE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW002';

function readToken(): string {
  const raw = readFileSync(join(PROJECT_DIR, '.studio', 'session.json'), 'utf8');
  const parsed = JSON.parse(raw) as { token?: unknown };
  if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
    throw new Error(`session.json 缺少 token：${raw}`);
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

interface SwissFamilyMeta {
  readonly id: string;
  readonly version: string;
  readonly digest: string;
}

function readSwissFamilyMeta(): SwissFamilyMeta {
  return JSON.parse(
    readFileSync(join(STYLE_FAMILIES_DIR, 'swiss-editorial', 'family.json'), 'utf8'),
  ) as SwissFamilyMeta;
}

function buildHomeBlocks(
  headerTitle: string,
  family: SwissFamilyMeta,
): readonly Record<string, unknown>[] {
  return [
    {
      source: 'design',
      instanceId: HOME_BLOCK_INSTANCE_ID,
      blockId: 'accordion-panels',
      blockVersion: '1.0.0',
      variantId: 'default',
      family: {
        id: family.id,
        version: family.version,
        digest: family.digest,
      },
      params: {
        headerPreset: 'lockup-editorial',
        headerTitle,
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
  ];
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

    const swissFamily = readSwissFamilyMeta();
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
      const blocks = isHome ? buildHomeBlocks('首页展陈', swissFamily) : [];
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
  initFixtureGit(PROJECT_DIR, 'v2-wave1-collab-e2e');
}

function restoreFixtureToV1(): void {
  rmSync(join(PROJECT_DIR, '.lock'), { force: true });
  rmSync(join(PROJECT_DIR, '.studio', 'ai-focus.json'), { force: true });
  rmSync(join(PROJECT_DIR, '.studio', 'ai-policy.json'), { force: true });
  rmSync(join(PROJECT_DIR, '.studio', 'ai-taste.json'), { force: true });
  rmSync(join(PROJECT_DIR, '.studio', 'ai-proposals'), { recursive: true, force: true });
  resetProjectPreservingStudio();
  initFixtureGit(PROJECT_DIR, 'fixture');
}

async function assertCleanCopyAndShortButtons(container: Locator): Promise<void> {
  const audit = await container.evaluate((el) => {
    const visibleButtons = Array.from(el.querySelectorAll('button'))
      .filter((btn) => {
        const psb = btn.getAttribute('data-psb') ?? '';
        if (psb.startsWith('proposal-item-')) {
          return false;
        }
        const style = window.getComputedStyle(btn);
        return style.display !== 'none' && style.visibility !== 'hidden';
      })
      .map((btn) => {
        const psb = btn.getAttribute('data-psb') ?? '';
        if (psb.startsWith('ai-tier-')) {
          const titleEl = btn.querySelector('.psb-ai-tier-title');
          return (titleEl?.textContent ?? btn.textContent ?? '').trim();
        }
        return (btn.textContent ?? '').trim();
      })
      .filter((text) => text.length > 0);

    const longButtons = visibleButtons.filter((text) => {
      const cjkCount = (text.match(/[\u4e00-\u9fff]/gu) ?? []).length;
      return cjkCount > 8;
    });

    const visibleText = (el as HTMLElement).innerText ?? '';
    const hasParentheses = /[()（）]/u.test(visibleText);

    const proseNodes = Array.from(el.querySelectorAll('p, .psb-ai-guide-line'))
      .map((node) => (node.textContent ?? '').trim())
      .filter((text) => text.length > 120);

    return { longButtons, hasParentheses, proseNodes };
  });

  expect(audit.hasParentheses).toBe(false);
  expect(audit.longButtons).toEqual([]);
  expect(audit.proseNodes).toEqual([]);
}

test.describe('Wave 1-Merge 跨轨集成端到端验收（1A+1B+1C+1D+1E）', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await upgradeFixtureToV2();
  });

  test.afterAll(() => {
    restoreFixtureToV1();
  });

  test('全链路：#/ai 接入与品味档案 → 会话锁拦截 423 → 提案箱卷帘/并排视觉对比 → 选择性采纳 → 1s SSE 热刷新与 focusBlock 高亮', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await injectToken(page);
    const token = readToken();

    // =========================================================================
    // 1. #/ai 接入向导、安全档位、连通检测与摄影品味档案
    // =========================================================================
    await page.goto('/#/ai');
    const aiHub = page.locator('[data-psb="ai-hub-page"]');
    await expect(aiHub).toBeVisible({ timeout: 20_000 });

    // 默认激活「AI 指令」向导页签与复制接入指令按钮
    await expect(page.locator('[data-psb="ai-wizard-tab-prompt"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const copyPromptBtn = page.locator('[data-psb="ai-copy-prompt-btn"]');
    await expect(copyPromptBtn).toBeVisible();
    await expect(copyPromptBtn).toHaveText('复制接入指令');

    // 安全档位先切「全部暂存」(staging) 再切回「分级把关」(tiered)
    const stagingBtn = page.locator('[data-psb="ai-tier-staging"]');
    const stagingResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/ai/policy') && res.request().method() === 'POST',
    );
    await stagingBtn.click();
    expect((await stagingResPromise).status()).toBe(200);
    await expect(stagingBtn).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText('全部暂存');

    const tieredBtn = page.locator('[data-psb="ai-tier-tiered"]');
    const policyResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/ai/policy') && res.request().method() === 'POST',
    );
    await tieredBtn.click();
    const policyRes = await policyResPromise;
    expect(policyRes.status()).toBe(200);
    await expect(tieredBtn).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText('分级把关');

    // 检测连通
    const probeBtn = page.locator('[data-psb="ai-probe-btn"]');
    await expect(probeBtn).toHaveText('检测连通');
    await probeBtn.click();
    const probeResult = page.locator('[data-psb="ai-probe-result"]');
    await expect(probeResult).toBeVisible({ timeout: 20_000 });
    await expect(probeResult).toContainText('连接正常');

    // 摄影品味档案：修改配置 → POST /api/ai/taste → 刷新页面验证持久化
    const tasteForm = page.locator('[data-psb="ai-hub-taste"]');
    await expect(tasteForm).toBeVisible();
    await selectUiOption(page, page.locator('[data-psb="ai-taste-spacing"]'), 'spacious');
    await selectUiOption(page, page.locator('[data-psb="ai-taste-tone"]'), 'warm-slate');
    await selectUiOption(page, page.locator('[data-psb="ai-taste-voice"]'), 'minimal');
    await selectUiOption(page, page.locator('[data-psb="ai-taste-watermark"]'), 'corner');
    await page.locator('[data-psb="ai-taste-rules"]').fill('保持大留白，避免高饱和点缀色');

    const tasteSavePromise = page.waitForResponse(
      (res) => res.url().includes('/api/ai/taste') && res.request().method() === 'POST',
    );
    await page.locator('[data-psb="ai-taste-save-btn"]').click();
    const tasteSaveRes = await tasteSavePromise;
    expect(tasteSaveRes.status()).toBe(200);
    await expect(page.locator('[data-psb="ai-taste-status"]')).toContainText('刚刚已保存');

    // 刷新页面确认持久化回填
    await page.reload();
    await expect(page.locator('[data-psb="ai-hub-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="ai-tier-tiered"]')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.locator('[data-psb="ai-taste-spacing"] + input')).toHaveValue('spacious');
    await expect(page.locator('[data-psb="ai-taste-tone"] + input')).toHaveValue('warm-slate');
    await expect(page.locator('[data-psb="ai-taste-voice"] + input')).toHaveValue('minimal');
    await expect(page.locator('[data-psb="ai-taste-watermark"] + input')).toHaveValue('corner');
    await expect(page.locator('[data-psb="ai-taste-rules"]')).toHaveValue(
      '保持大留白，避免高饱和点缀色',
    );

    // 校验无括号、短按钮 <= 8 字、无长篇大论，并截实机图
    await assertCleanCopyAndShortButtons(aiHub);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, 'ai-hub-page.png'),
      fullPage: true,
    });

    // =========================================================================
    // 2. 打开首页编辑器 #/pages/<homeId> 并触发 AI 接管只读锁（session.locked）
    // =========================================================================
    await page.goto(`/#/pages/${HOME_PAGE_ID}`);
    const blockEditor = page.locator('[data-psb="block-editor"]');
    await expect(blockEditor).toBeVisible({ timeout: 20_000 });

    const pill = page.locator('[data-psb="collab-pill"]');
    await expect(pill).toHaveCount(0);

    const lockPath = join(PROJECT_DIR, '.lock');
    const sessionId = '01JD8Q2W3X4Y5Z6A7B8C9DW1M1';
    writeFileSync(
      lockPath,
      JSON.stringify(
        {
          pid: process.pid,
          host: 'E2E-W1-AGENT',
          startedAt: new Date().toISOString(),
          appVersion: '0.0.0-e2e',
          mode: 'session',
          sessionId,
          clientName: 'codex',
          task: 'wave1-collab-e2e',
        },
        null,
        2,
      ),
      'utf8',
    );

    try {
      const lockNotify = await page.request.post('/api/collab/session', {
        headers: { 'x-psb-token': token },
        data: { event: 'locked', sessionId, clientName: 'codex' },
      });
      expect(lockNotify.status()).toBe(200);

      await expect(pill).toHaveAttribute('data-state', 'locked', { timeout: 3_000 });
      await expect(pill).toHaveText('AI 锁定中');
      const banner = page.locator('[data-psb="collab-banner"]');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('AI 正在修改页面，已锁定手动编辑');

      // PageEditorPage / BlockEditorView 切入只读态，保存按钮禁用
      await expect(blockEditor).toHaveAttribute('data-readonly', 'true');
      await expect(page.locator('[data-psb="save-page"]')).toBeDisabled();

      // HTTP 423 守卫拦截人工写入请求
      const blockedSave = await page.request.post('/api/save', {
        headers: { 'x-psb-token': token },
        data: { kind: 'project', id: 'project.json', patch: { site: { name: '阻断写入' } } },
      });
      expect(blockedSave.status()).toBe(423);

      // =========================================================================
      // 3. 暂存多条目提案 + 释放会话锁 → 侧边栏角标 → ProposalsDrawer 卷帘/并排截图
      // =========================================================================
      const proposalListRes = await page.request.get('/api/proposals', {
        headers: { 'x-psb-token': token },
      });
      expect(proposalListRes.status()).toBe(200);
      const proposalListJson = (await proposalListRes.json()) as {
        ok: boolean;
        value: { currentRevision: string };
      };
      expect(proposalListJson.ok).toBe(true);
      const baseRevision = proposalListJson.value.currentRevision;

      const swissFamily = readSwissFamilyMeta();
      const proposalId = 'prop-wave1-merge-1';
      const proposalsDir = join(PROJECT_DIR, '.studio', 'ai-proposals');
      mkdirSync(proposalsDir, { recursive: true });
      writeFileSync(
        join(proposalsDir, `${proposalId}.json`),
        JSON.stringify(
          {
            version: 1,
            id: proposalId,
            title: '首页展陈标题与色盘调整',
            summary: '修改首页展陈主标题，并附加一条可选色盘调整',
            status: 'pending',
            safetyTier: 'tiered',
            baseRevision,
            createdAt: '2026-12-18T10:00:00.000Z',
            updatedAt: '2026-12-18T10:00:00.000Z',
            overlay: {
              passed: true,
              errorCount: 0,
              warningCount: 0,
              previewPageIds: [HOME_PAGE_ID],
            },
            items: [
              {
                id: 'item-home-blocks',
                title: '更新首页展陈标题',
                meta: '首页板块',
                operation: 'update-page-blocks',
                targetKind: 'page',
                targetId: HOME_PAGE_ID,
                targetPath: `content/pages/${HOME_PAGE_ID}.md`,
                risk: 'medium',
                patch: { blocks: buildHomeBlocks('光影新章展陈', swissFamily) },
                selectedByDefault: true,
              },
              {
                id: 'item-site-theme',
                title: '切换浅纸色盘',
                meta: '全站主题',
                operation: 'update-site-theme',
                targetKind: 'project',
                targetId: 'project',
                targetPath: 'project.json',
                risk: 'low',
                patch: { theme: { palette: 'paper' } },
                selectedByDefault: true,
              },
            ],
          },
          null,
          2,
        ),
        'utf8',
      );
    } finally {
      rmSync(lockPath, { force: true });
    }

    const releaseNotify = await page.request.post('/api/collab/session', {
      headers: { 'x-psb-token': token },
      data: { event: 'released', sessionId, proposalId: 'prop-wave1-merge-1' },
    });
    expect(releaseNotify.status()).toBe(200);

    await expect(pill).toHaveCount(0, { timeout: 3_000 });
    await expect(page.locator('[data-psb="collab-banner"]')).toHaveCount(0);

    // 退出全屏页面编辑器以展示主侧边栏，校验「提案箱」角标并打开 ProposalsDrawer
    await page.goto('/#/project');
    const proposalBadge = page.locator('[data-psb="nav-proposals-badge"]');
    await expect(proposalBadge).toBeVisible({ timeout: 5_000 });
    await expect(proposalBadge).toHaveText('1');

    const previewResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/proposals/prop-wave1-merge-1/preview') &&
        res.request().method() === 'GET',
    );
    await page.locator('[data-psb="nav-proposals"]').click();
    const drawer = page.locator('[data-psb="proposals-drawer"]');
    await expect(drawer).toBeVisible({ timeout: 10_000 });
    expect((await previewResPromise).status()).toBe(200);

    // 等待卷帘 diff 视图与前后 iframe 真内容就绪，校验桌面/手机视口、零括号与短按钮，截卷帘截图
    await expect(page.locator('[data-psb="diff-mode-wipe"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-psb="diff-wipe-slider"]')).toBeVisible({ timeout: 20_000 });
    const wipeAfterFrame = page.locator('[data-psb="diff-wipe-after"] iframe');
    await expect
      .poll(
        async () => {
          const handle = await wipeAfterFrame.elementHandle();
          const child = await handle?.contentFrame();
          const text = await child
            ?.locator('body')
            .innerText()
            .catch(() => '');
          return text ?? '';
        },
        { timeout: 15_000, intervals: [150] },
      )
      .toContain('光影新章展陈');
    await page.locator('[data-psb="diff-wipe-slider"]').fill('55');
    await expect(page.locator('[data-psb="diff-wipe-after"]')).toHaveCSS(
      'clip-path',
      /inset\(0(px)? 45% 0(px)? 0(px)?\)/u,
    );

    await assertCleanCopyAndShortButtons(drawer);
    await page.screenshot({
      path: join(SCREENSHOT_DIR, 'proposals-drawer-wipe.png'),
    });

    // 切换到「并排」对比模式，等待双栏 iframe 渲染完成并截图
    await page.locator('[data-psb="diff-mode-split"]').click();
    await expect(page.locator('[data-psb="diff-mode-split"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-psb="diff-split-shell"]')).toBeVisible();
    const splitAfterFrame = page.locator('[data-psb="diff-split-shell"] iframe[title="改后"]');
    await expect
      .poll(
        async () => {
          const handle = await splitAfterFrame.elementHandle();
          const child = await handle?.contentFrame();
          const text = await child
            ?.locator('body')
            .innerText()
            .catch(() => '');
          return text ?? '';
        },
        { timeout: 15_000, intervals: [150] },
      )
      .toContain('光影新章展陈');
    await page.screenshot({
      path: join(SCREENSHOT_DIR, 'proposals-drawer-split.png'),
    });

    // 校验桌面 / 手机视口切换
    await page.locator('[data-psb="diff-vp-mobile"]').click();
    await expect(page.locator('[data-psb="diff-split-shell"]')).toHaveClass(/is-mobile/u);
    await page.locator('[data-psb="diff-vp-desktop"]').click();
    await expect(page.locator('[data-psb="diff-split-shell"]')).not.toHaveClass(/is-mobile/u);

    // =========================================================================
    // 4. 选择性采纳第 1 条（取消勾选第 2 条）→ 校验部分落盘 → <= 1s SSE 热刷新 & ?focusBlock=
    // =========================================================================
    const checkTheme = page.locator('[data-psb="proposal-check-item-site-theme"]');
    await expect(checkTheme).toBeChecked();
    await checkTheme.uncheck();
    await expect(page.locator('[data-psb="proposal-apply-btn"]')).toContainText('采纳1');

    const applyPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/proposals/prop-wave1-merge-1/apply') &&
        res.request().method() === 'POST',
    );
    await page.locator('[data-psb="proposal-apply-btn"]').click();
    const applyRes = await applyPromise;
    expect(applyRes.status()).toBe(200);
    const applyJson = (await applyRes.json()) as {
      ok: boolean;
      value: {
        proposal: { status: string; items: Array<{ id: string; applied?: boolean }> };
        touchedPaths: string[];
      };
    };
    expect(applyJson.ok).toBe(true);
    expect(applyJson.value.proposal.status).toBe('partially-applied');
    expect(applyJson.value.touchedPaths).toContain(`content/pages/${HOME_PAGE_ID}.md`);
    expect(applyJson.value.touchedPaths).not.toContain('project.json');

    // 验证第 1 条已落盘而第 2 条（浅纸色盘）未落盘
    const updatedHomeMd = readFileSync(
      join(PROJECT_DIR, 'content', 'pages', `${HOME_PAGE_ID}.md`),
      'utf8',
    );
    expect(updatedHomeMd).toContain('光影新章展陈');
    const updatedProjectJson = JSON.parse(
      readFileSync(join(PROJECT_DIR, 'project.json'), 'utf8'),
    ) as {
      site?: { theme?: { palette?: string } };
    };
    expect(updatedProjectJson.site?.theme?.palette).not.toBe('paper');

    await page.locator('[data-psb="proposals-close"]').click();
    await expect(drawer).toHaveCount(0);

    // 校验 <= 1s SSE 热刷新：外部修改作品文件后，不刷新页面在 1.5s 内自动同步到 UI
    await page.goto('/#/media');
    await expect(page.locator('[data-psb="media-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="media-tile"][aria-label="旷野独帧"]')).toBeVisible();

    const workFile = join(PROJECT_DIR, 'content', 'works', `${WORK_SINGLE_ID}.md`);
    const originalWork = readFileSync(workFile, 'utf8');
    try {
      await page.waitForTimeout(300);
      const startedAt = Date.now();
      writeFileSync(
        workFile,
        originalWork.replace('title: 旷野独帧', 'title: 旷野联调热刷新'),
        'utf8',
      );

      await expect(
        page.locator('[data-psb="media-tile"][aria-label="旷野联调热刷新"]'),
      ).toBeVisible({
        timeout: 1_500,
      });
      expect(Date.now() - startedAt).toBeLessThanOrEqual(1_500);
    } finally {
      writeFileSync(workFile, originalWork, 'utf8');
    }

    // 先构建预览（包含采纳后的「光影新章展陈」），再用 ?focusBlock= 进入页面编辑器验证高亮定位
    await page.goto('/#/preview');
    await page.locator('[data-psb="preview-build-btn"]').click();
    await expect(page.locator('iframe[data-psb="preview-frame"]').first()).toBeVisible({
      timeout: 120_000,
    });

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
          const block = child.locator(`[data-block-instance="${HOME_BLOCK_INSTANCE_ID}"]`);
          if ((await block.count()) === 0) {
            return false;
          }
          const text = await block.first().textContent();
          const attr = await block.first().getAttribute('data-psb-focus-highlight');
          return attr === 'true' && (text?.includes('光影新章展陈') ?? false);
        },
        { timeout: 15_000, intervals: [150] },
      )
      .toBe(true);
  });
});
