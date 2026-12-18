/**
 * Track 1D 端到端视觉对比、安全策略与提案生命周期实机测试（ADR-0111）：
 *
 * - 通过 `POST /api/open` 切入独立 v2 Git 临时站点，测试结束后切回 `tests/.tmp/e2e-studio`；
 * - 校验 `/api/ai/policy` 读写与非法档位拒绝；
 * - 校验 `/api/proposals`、`/api/proposals/:id/preview`（JSON 与 `?side=before`/`?side=after` 真实渲染 HTML 进 Playwright 浏览器）；
 * - 在 Vite 实时浏览器中挂载 `ProposalsDrawer` 组件，验证三栏布局、卷帘滑杆 `clip-path`、并排模式、桌面/手机视口切换、逐项勾选计数、选择性采纳、续接采纳、丢弃与无括号短按钮文案纪律；
 * - 校验 `/api/proposals/:id/apply`（含 `If-Match` `revision-conflict` 拦截与单意图 Git 提交）及 `/api/proposals/:id/discard`。
 */

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MINIMAL_FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'minimal');
const DEFAULT_E2E_PROJECT = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');
const SWISS_FAMILY_ROOT = join(
  REPO_ROOT,
  'apps',
  'site-runtime',
  'style-families',
  'swiss-editorial',
);
const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const EXISTING_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';

let v2Root = '';
let studioToken = '';

function readStudioToken(): string {
  const raw = readFileSync(join(DEFAULT_E2E_PROJECT, '.studio', 'session.json'), 'utf8');
  const parsed = JSON.parse(raw) as { token?: unknown };
  if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
    throw new Error(`session.json 缺少 token：${raw}`);
  }
  return parsed.token;
}

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolveOut, reject) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'user.name=psb-e2e',
        '-c',
        'user.email=e2e@test.local',
        ...args,
      ],
      { cwd, windowsHide: true },
      (error, stdout, stderr) => {
        if (error === null) {
          resolveOut(String(stdout));
        } else {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr || error.message)}`));
        }
      },
    );
  });
}

function buildHomePageMarkdown(options: {
  readonly title: string;
  readonly familyRef: { readonly id: string; readonly version: string; readonly digest: string };
  readonly headingText: string;
  readonly bodyText: string;
  readonly includeBlock: boolean;
}): string {
  const frontMatter = {
    id: HOME_PAGE_ID,
    kind: 'home',
    parentId: null,
    title: options.title,
    intro: { 'zh-CN': '原始导语文案', en: 'Original intro' },
    inNavigation: true,
    order: 0,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      pageHeading: 'show',
      blocks: options.includeBlock
        ? [
            {
              source: 'design',
              instanceId: '01JD8Q2W3X4Y5Z6A7B8C9D0001',
              family: options.familyRef,
              blockId: 'hero-bleed',
              blockVersion: '1.0.0',
              variantId: 'default',
              params: {},
              bindings: {
                featured: {
                  type: 'works',
                  workIds: [EXISTING_WORK_ID],
                },
                title: {
                  type: 'text',
                  value: { 'zh-CN': options.headingText, en: 'Heading' },
                },
                subtitle: {
                  type: 'text',
                  value: { 'zh-CN': options.bodyText, en: 'Subtitle' },
                },
              },
            },
          ]
        : [],
      chrome: { navigation: 'neutral', footer: 'neutral' },
    },
  };
  return `---\n${JSON.stringify(frontMatter, null, 2)}\n---\n\n`;
}

async function prepareV2ProposalsSite(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-e2e-proposals-'));
  for (const entry of await readdir(MINIMAL_FIXTURE)) {
    await cp(join(MINIMAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }

  const familyRaw = JSON.parse(await readFile(join(SWISS_FAMILY_ROOT, 'family.json'), 'utf8')) as {
    id: string;
    version: string;
    digest: string;
  };
  const familyRef = {
    id: familyRaw.id,
    version: familyRaw.version,
    digest: familyRaw.digest,
  };

  const projectRaw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as {
    site: Record<string, unknown>;
    [key: string]: unknown;
  };
  const nextSite = { ...projectRaw.site };
  delete nextSite['preset'];
  nextSite['locales'] = ['zh-CN', 'en'];
  nextSite['sourceLocale'] = 'zh-CN';
  nextSite['styleFamily'] = familyRef;
  nextSite['theme'] = {
    palette: 'darkroom',
    fontPair: 'serif-editorial',
    radiusTier: 'sharp',
    buttonKit: 'minimal-rail',
    scalePreset: 'standard',
  };
  await writeFile(
    join(root, 'project.json'),
    `${JSON.stringify({ ...projectRaw, schemaVersion: 2, site: nextSite }, null, 2)}\n`,
    'utf8',
  );

  const hasHeroBleed = existsSync(
    join(SWISS_FAMILY_ROOT, 'blocks', 'hero-bleed', '1.0.0', 'block.json'),
  );
  await writeFile(
    join(root, 'content', 'pages', `${HOME_PAGE_ID}.md`),
    buildHomePageMarkdown({
      title: '光影主页原版',
      familyRef,
      headingText: '线上原版标题',
      bodyText: '线上原版正文',
      includeBlock: hasHeroBleed,
    }),
    'utf8',
  );

  // 写入最小 1×1 WebP 派生图供 hero-bleed 板块解析与浏览器真实预览
  const assetSha = 'ebf4f635a17d10d6eb46ba680b70142419aa3220f228001a036d311a22ee9d2a';
  const publicDir = join(root, 'assets', 'public', assetSha);
  await mkdir(publicDir, { recursive: true });
  await writeFile(
    join(publicDir, '1.webp'),
    Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=', 'base64'),
  );

  await writeFile(
    join(root, '.gitignore'),
    '.studio/\n.lock\n.preview/\n.drafts/\n.trash/\nchecks/\ndist/\n',
    'utf8',
  );
  await runGit(['init', '-q'], root);
  await runGit(['add', '-A'], root);
  await runGit(['commit', '-q', '-m', 'psb init: v2 proposals fixture'], root);
  return root;
}

async function apiPost<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(path, {
    headers: { 'x-psb-token': studioToken },
    data,
  });
  return (await res.json()) as T;
}

async function apiGet<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(path, {
    headers: { 'x-psb-token': studioToken },
  });
  return (await res.json()) as T;
}

async function mountProposalsDrawerInBrowser(page: Page): Promise<void> {
  await page.addInitScript((tok: string) => {
    window.sessionStorage.setItem('psb.studio.token', tok);
  }, studioToken);
  await page.route('**/__track1d_drawer__.html', async (route) => {
    const indexUrl = new URL('/', route.request().url()).toString();
    const res = await route.fetch({ url: indexUrl });
    const indexHtml = await res.text();
    const body = indexHtml.replace(/<script[^>]*src="\/src\/main\.tsx"[^>]*><\/script>/u, '');
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body,
    });
  });
  await page.goto('/__track1d_drawer__.html');
  await page.waitForLoadState('domcontentloaded');

  await page.evaluate(async () => {
    const mainRes = await fetch('/src/main.tsx');
    const mainSource = await mainRes.text();
    const clientImportMatch = /from\s+["']([^"']*react-dom[^"']*)["']/u.exec(mainSource);
    if (clientImportMatch === null) {
      throw new Error(`无法从 /src/main.tsx 解析 react-dom/client 入口：${mainSource}`);
    }
    const drawerUrl: string = '/src/ui/features/proposals/ProposalsDrawer.tsx';
    const drawerSource = await (await fetch(drawerUrl)).text();
    const reactImportMatch = /from\s+["']([^"']*\/deps\/react\.js[^"']*)["']/u.exec(drawerSource);
    if (reactImportMatch === null) {
      throw new Error(`无法从 ProposalsDrawer.tsx 解析 react 入口：${drawerSource.slice(0, 400)}`);
    }
    const reactMod = (await import(/* @vite-ignore */ reactImportMatch[1]!)) as {
      createElement?: (type: unknown, props?: Record<string, unknown>) => unknown;
      default?: { createElement?: (type: unknown, props?: Record<string, unknown>) => unknown };
    };
    const reactDomClientMod = (await import(/* @vite-ignore */ clientImportMatch[1]!)) as {
      createRoot?: (container: Element) => { render: (node: unknown) => void };
      default?: { createRoot?: (container: Element) => { render: (node: unknown) => void } };
    };
    const createElement = reactMod.createElement ?? reactMod.default?.createElement;
    const createRoot = reactDomClientMod.createRoot ?? reactDomClientMod.default?.createRoot;
    if (createElement === undefined || createRoot === undefined) {
      throw new Error('React/ReactDOM exports missing');
    }
    const drawerMod = (await import(/* @vite-ignore */ drawerUrl)) as {
      ProposalsDrawer: unknown;
    };

    const container = document.getElementById('root');
    if (container === null) {
      throw new Error('#root missing');
    }
    container.innerHTML = '';
    const root = createRoot(container);
    root.render(
      createElement(drawerMod.ProposalsDrawer, {
        open: true,
        variant: 'drawer',
      }),
    );
  });
}

test.describe('Track 1D AI 提案安全把关与视觉对比抽屉 E2E', () => {
  test.beforeAll(async ({ request }) => {
    studioToken = readStudioToken();
    v2Root = await prepareV2ProposalsSite();

    const opened = await apiPost<{ ok: boolean }>(request, '/api/open', { root: v2Root });
    expect(opened.ok).toBe(true);
  });

  test.afterAll(async ({ request }) => {
    await apiPost(request, '/api/open', { root: DEFAULT_E2E_PROJECT }).catch(() => undefined);
    if (v2Root !== '') {
      await rm(v2Root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(
        () => undefined,
      );
    }
  });

  test('策略切换、真实 before/after HTML 渲染、ProposalsDrawer 交互与采纳/丢弃完整闭环', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. /api/ai/policy GET 默认 tiered -> POST staging -> 非法值拒绝
    const policyGet = await apiGet<{ ok: boolean; value: { safetyTier: string } }>(
      request,
      '/api/ai/policy',
    );
    expect(policyGet.ok).toBe(true);
    expect(policyGet.value.safetyTier).toBe('tiered');

    const policySet = await apiPost<{ ok: boolean; value: { safetyTier: string } }>(
      request,
      '/api/ai/policy',
      { safetyTier: 'staging' },
    );
    expect(policySet.ok).toBe(true);
    expect(policySet.value.safetyTier).toBe('staging');

    const policyBad = await apiPost<{ ok: boolean; errorKind: string }>(request, '/api/ai/policy', {
      safetyTier: 'invalid-tier',
    });
    expect(policyBad.ok).toBe(false);
    expect(policyBad.errorKind).toBe('usage');

    // 2. 通过 /api/proposals 取回真实 baseRevision，并写入两条待审提案
    const initialProposals = await apiGet<{
      ok: boolean;
      value: { currentRevision: string };
    }>(request, '/api/proposals');
    expect(initialProposals.ok).toBe(true);
    const baseRevision = initialProposals.value.currentRevision;
    expect(baseRevision).toMatch(/^[a-f0-9]{64}$/u);

    const familyRaw = JSON.parse(
      await readFile(join(SWISS_FAMILY_ROOT, 'family.json'), 'utf8'),
    ) as { id: string; version: string; digest: string };
    const familyRef = {
      id: familyRaw.id,
      version: familyRaw.version,
      digest: familyRaw.digest,
    };

    const hasHeroBleed = existsSync(
      join(SWISS_FAMILY_ROOT, 'blocks', 'hero-bleed', '1.0.0', 'block.json'),
    );
    const afterBlocks = hasHeroBleed
      ? [
          {
            source: 'design',
            instanceId: '01JD8Q2W3X4Y5Z6A7B8C9D0001',
            family: familyRef,
            blockId: 'hero-bleed',
            blockVersion: '1.0.0',
            variantId: 'default',
            params: {},
            bindings: {
              featured: {
                type: 'works',
                workIds: [EXISTING_WORK_ID],
              },
              title: {
                type: 'text',
                value: { 'zh-CN': '改后新版视觉标题', en: 'After Visual Heading' },
              },
              subtitle: {
                type: 'text',
                value: { 'zh-CN': '改后新版视觉正文说明', en: 'After Visual Body' },
              },
            },
          },
        ]
      : [];

    const propApplyId = 'prop-e2e-visual-1';
    const propDiscardId = 'prop-e2e-discard-2';

    const proposalsDir = join(v2Root, '.studio', 'ai-proposals');
    await mkdir(proposalsDir, { recursive: true });

    await writeFile(
      join(proposalsDir, `${propApplyId}.json`),
      JSON.stringify(
        {
          version: 1,
          id: propApplyId,
          title: '首页文案与色盘改版',
          summary: '修改首页文字板块并切换浅纸色盘',
          status: 'pending',
          safetyTier: 'staging',
          baseRevision,
          createdAt: '2026-10-18T02:00:00.000Z',
          updatedAt: '2026-10-18T02:00:00.000Z',
          overlay: {
            passed: true,
            errorCount: 0,
            warningCount: 0,
            previewPageIds: [HOME_PAGE_ID],
          },
          items: [
            {
              id: 'item-blocks',
              title: '更新首页展示标题',
              meta: '首页板块',
              operation: 'update-page-blocks',
              targetKind: 'page',
              targetId: HOME_PAGE_ID,
              targetPath: `content/pages/${HOME_PAGE_ID}.md`,
              risk: 'medium',
              patch: { blocks: afterBlocks },
              selectedByDefault: true,
            },
            {
              id: 'item-theme',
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

    await writeFile(
      join(proposalsDir, `${propDiscardId}.json`),
      JSON.stringify(
        {
          version: 1,
          id: propDiscardId,
          title: '测试待丢弃提案',
          status: 'pending',
          safetyTier: 'staging',
          baseRevision,
          createdAt: '2026-10-18T01:00:00.000Z',
          updatedAt: '2026-10-18T01:00:00.000Z',
          items: [
            {
              id: 'item-discard-work',
              title: '修改作品名称',
              meta: '作品集',
              operation: 'update-copy-i18n',
              targetKind: 'work',
              targetId: EXISTING_WORK_ID,
              risk: 'low',
              patch: { title: '不应落盘的作品名' },
              selectedByDefault: true,
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    // 3. /api/proposals 与 /api/proposals/:id/preview 验证真实 before/after HTML
    const listRes = await apiGet<{
      ok: boolean;
      value: { proposals: Array<{ id: string }>; currentRevision: string };
    }>(request, '/api/proposals');
    expect(listRes.ok).toBe(true);
    expect(listRes.value.proposals.map((p) => p.id)).toEqual([propApplyId, propDiscardId]);

    const previewJson = await apiGet<{
      ok: boolean;
      value: {
        proposalId: string;
        pageId: string;
        beforeHtml: string;
        afterHtml: string;
      };
    }>(request, `/api/proposals/${propApplyId}/preview`);
    expect(previewJson.ok).toBe(true);
    expect(previewJson.value.beforeHtml).toContain('线上原版标题');
    expect(previewJson.value.afterHtml).toContain('改后新版视觉标题');
    expect(previewJson.value.beforeHtml).not.toBe(previewJson.value.afterHtml);

    // 在真实 Playwright 浏览器打开 ?side=before 与 ?side=after，确认无报错且真实渲染差异可见
    await page.goto(`/api/proposals/${propApplyId}/preview?side=before`);
    await expect(page.locator('body')).toContainText('线上原版标题');

    await page.goto(`/api/proposals/${propApplyId}/preview?side=after`);
    await expect(page.locator('body')).toContainText('改后新版视觉标题');

    // 4. 在真实浏览器挂载 ProposalsDrawer，测试交互、diff 控件、文案纪律与后端采纳/丢弃
    await mountProposalsDrawerInBrowser(page);
    const drawer = page.locator('[data-psb="proposals-drawer"]');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(`[data-psb="proposal-item-${propApplyId}"]`)).toBeVisible();
    await expect(drawer.locator(`[data-psb="proposal-item-${propDiscardId}"]`)).toBeVisible();

    // 验证文案纪律：抽屉内所有按钮/标签无括号，按钮文案简短（<= 8 字符，不含计数角标）
    const copyAudit = await page.evaluate(() => {
      const root = document.querySelector('[data-psb="proposals-drawer"]');
      if (root === null) return { found: false, hasParens: true, longButtons: [] as string[] };
      const allText = root.textContent ?? '';
      const hasParens = /[()（）]/u.test(allText);
      const longButtons: string[] = [];
      for (const btn of root.querySelectorAll('button')) {
        const clone = btn.cloneNode(true) as HTMLElement;
        for (const badge of clone.querySelectorAll(
          '.psb-proposals-btn-count, .psb-proposals-tag',
        )) {
          badge.remove();
        }
        const label = (clone.textContent ?? '').replace(/\s+/gu, ' ').trim();
        if (label.length > 8 && !btn.classList.contains('psb-proposals-item-btn')) {
          longButtons.push(label);
        }
      }
      const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
      return { found: true, hasParens, longButtons, docOverflow };
    });
    expect(copyAudit.found).toBe(true);
    expect(copyAudit.hasParens).toBe(false);
    expect(copyAudit.longButtons).toEqual([]);
    expect(copyAudit.docOverflow).toBe(false);

    // 验证 iframe 内已加载改前/改后渲染内容
    const wipeShell = drawer.locator('[data-psb="diff-wipe-shell"]');
    await expect(wipeShell).toBeVisible();
    await expect(wipeShell.locator('iframe')).toHaveCount(2);

    // 拖动卷帘滑杆到 25 -> clip-path 变为 inset(0 75% 0 0)
    await drawer.locator('[data-psb="diff-wipe-slider"]').fill('25');
    await expect(drawer.locator('[data-psb="diff-wipe-after"]')).toHaveAttribute(
      'style',
      /inset\(0(?:px)?\s+75%\s+0(?:px)?\s+0(?:px)?\)/u,
    );

    // 切换并排模式 & 手机视口
    await drawer.locator('[data-psb="diff-mode-split"]').click();
    await expect(drawer.locator('[data-psb="diff-split-shell"]')).toBeVisible();
    await expect(drawer.locator('[data-psb="diff-split-shell"] iframe')).toHaveCount(2);

    await drawer.locator('[data-psb="diff-vp-mobile"]').click();
    await expect(drawer.locator('[data-psb="diff-split-shell"]')).toHaveClass(/is-mobile/u);
    await drawer.locator('[data-psb="diff-vp-desktop"]').click();
    await expect(drawer.locator('[data-psb="diff-split-shell"]')).not.toHaveClass(/is-mobile/u);

    // 切回提案 2 并在 UI 点击「丢弃」
    await drawer.locator(`[data-psb="proposal-item-${propDiscardId}"]`).click();
    await drawer.locator('[data-psb="proposal-discard-btn"]').click();
    await expect(drawer.locator(`[data-psb="proposal-item-${propDiscardId}"]`)).toContainText(
      '已丢弃',
    );

    // 切回提案 1：验证 If-Match 冲突拦截（通过直接请求错误 expectedRevision）
    const conflictApply = await apiPost<{
      ok: boolean;
      errorKind: string;
      precondition?: { reason: string };
    }>(request, `/api/proposals/${propApplyId}/apply`, {
      itemIds: ['item-blocks'],
      expectedRevision: 'stale-revision-etag',
    });
    expect(conflictApply.ok).toBe(false);
    expect(conflictApply.errorKind).toBe('precondition');
    expect(conflictApply.precondition?.reason).toBe('revision-conflict');

    // 在 UI 取消勾选 item-theme，验证采纳计数从 2 变为 1，然后点击「采纳」部分采纳
    await drawer.locator(`[data-psb="proposal-item-${propApplyId}"]`).click();
    const applyBtn = drawer.locator('[data-psb="proposal-apply-btn"]');
    await expect(applyBtn).toContainText('2');
    await drawer.locator('[data-psb="proposal-check-item-theme"]').uncheck();
    await expect(applyBtn).toContainText('1');

    const beforeCommitCount = Number.parseInt(
      (await runGit(['rev-list', '--count', 'HEAD'], v2Root)).trim(),
      10,
    );

    await applyBtn.click();
    await expect(drawer.locator(`[data-psb="proposal-item-${propApplyId}"]`)).toContainText(
      '部分采纳',
    );

    // 回归 1（UI 续接采纳）：部分采纳后，已采纳项复选框禁用，剩余项自动保留勾选且可直接再次点击「采纳」完成全部采纳
    await expect(drawer.locator('[data-psb="proposal-check-item-blocks"]')).toBeDisabled();
    await expect(drawer.locator('[data-psb="proposal-check-item-theme"]')).toBeChecked();
    await expect(applyBtn).toContainText('1');
    await applyBtn.click();
    await expect(drawer.locator(`[data-psb="proposal-item-${propApplyId}"]`)).toContainText(
      '已采纳',
    );

    // 验证正式磁盘已更新首页板块、色盘已切换为 paper 且生成了单意图 Git 提交
    const afterCommitCount = Number.parseInt(
      (await runGit(['rev-list', '--count', 'HEAD'], v2Root)).trim(),
      10,
    );
    expect(afterCommitCount).toBe(beforeCommitCount + 2);
    const commitMsg = (await runGit(['log', '-1', '--pretty=%B'], v2Root)).trim();
    expect(commitMsg).toContain('psb ai proposal apply:');

    const updatedProjJson = JSON.parse(await readFile(join(v2Root, 'project.json'), 'utf8')) as {
      site: { theme?: { palette?: string } };
    };
    expect(updatedProjJson.site.theme?.palette).toBe('paper');

    const updatedHomeText = await readFile(
      join(v2Root, 'content', 'pages', `${HOME_PAGE_ID}.md`),
      'utf8',
    );
    expect(updatedHomeText).toContain('改后新版视觉标题');

    expect(pageErrors).toEqual([]);
  });
});
