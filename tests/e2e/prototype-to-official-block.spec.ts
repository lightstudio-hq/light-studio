/**
 * Track 2B `#/prototypes` 原型工坊 -> 规范检查 -> 提案箱采纳 -> 正式板块 端到端实机测试（ADR-0113）：
 *
 * - 真实 Studio 服务 + Playwright 浏览器进入 `#/prototypes`（「原型工坊」）；
 * - 校验三栏布局、零括号、按钮 ≤ 8 字符、无大段说明墙、四视口/主题/动效/换图工具条；
 * - 校验同源 `<iframe sandbox="allow-scripts allow-same-origin">` 真实注入 `--psb-*` 令牌且零控制台/CSP 报错；
 * - 校验 `规范检查` 红黄绿灯、`自动修复`、`转为正式`（tiered -> 提案箱 `ProposalsDrawer` 采纳 -> `blocks/` 落盘）与 `加入首页`。
 */

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type APIRequestContext } from '@playwright/test';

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

async function prepareV2PrototypeSite(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-e2e-proto-'));
  for (const entry of await readdir(MINIMAL_FIXTURE)) {
    await cp(join(MINIMAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }

  const familyRaw = JSON.parse(await readFile(join(SWISS_FAMILY_ROOT, 'family.json'), 'utf8')) as {
    id: string;
    version: string;
    digest: string;
  };
  const projectRaw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as {
    site: Record<string, unknown>;
    [key: string]: unknown;
  };
  const nextSite = { ...projectRaw.site };
  delete nextSite['preset'];
  nextSite['locales'] = ['zh-CN'];
  nextSite['sourceLocale'] = 'zh-CN';
  nextSite['styleFamily'] = {
    id: familyRaw.id,
    version: familyRaw.version,
    digest: familyRaw.digest,
  };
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

  const homeMd = `---\n${JSON.stringify(
    {
      id: HOME_PAGE_ID,
      kind: 'home',
      parentId: null,
      title: '原型工坊测试首页',
      intro: { 'zh-CN': '首页导语', en: 'Home intro' },
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        pageHeading: 'show',
        blocks: [],
        chrome: { navigation: 'neutral', footer: 'neutral' },
      },
    },
    null,
    2,
  )}\n---\n\n`;
  await writeFile(join(root, 'content', 'pages', `${HOME_PAGE_ID}.md`), homeMd, 'utf8');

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
  await runGit(['commit', '-q', '-m', 'psb init: v2 prototype e2e fixture'], root);
  return root;
}

async function apiPost<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(path, {
    headers: { 'x-psb-token': studioToken },
    data,
  });
  return (await res.json()) as T;
}

test.describe('Track 2B 原型工坊 -> 正式板块全链路 E2E', () => {
  test.beforeAll(async ({ request }) => {
    studioToken = readStudioToken();
    v2Root = await prepareV2PrototypeSite();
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

  test('原型工坊三栏布局、文案纪律、同源沙盒切换、红黄绿灯、自动修复与提案箱转正闭环', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.addInitScript((tok: string) => {
      if (window === window.top) {
        window.sessionStorage.setItem('psb.studio.token', tok);
      }
    }, studioToken);

    await page.goto('/#/project');
    await expect(page.locator('.psb-nav')).toBeVisible();
    await expect(page.locator('[data-psb="topbar-site-trigger"]')).toContainText('典型样本');

    // 等 Vite 开发态 StudioApp 首屏自动 open 默认夹具完成后，再切到本次隔离 v2Root
    const reopened = await apiPost<{ ok: boolean }>(request, '/api/open', { root: v2Root });
    expect(reopened.ok).toBe(true);

    // 点击侧栏「原型工坊」入口进入 #/prototypes
    const protoNavLink = page.locator('.psb-nav-item[href="#/prototypes"]');
    await expect(protoNavLink).toContainText('原型工坊');
    await protoNavLink.click();

    const lab = page.locator('[data-psb="prototype-lab"]');
    await expect(lab).toBeVisible();

    // 1. 校验三栏布局（左栏 < 中栏 < 右栏）与文案纪律（零括号、按钮 ≤ 8 字、无长段说明墙）
    const layoutAndCopy = await page.evaluate(() => {
      const root = document.querySelector('[data-psb="prototype-lab"]');
      if (root === null) return { ok: false, reason: 'missing-root' };
      const children = [...root.children].map((el) => el.getBoundingClientRect());
      const isThreeColumns =
        children.length === 3 && children[0]!.x < children[1]!.x && children[1]!.x < children[2]!.x;

      const fullText = root.textContent ?? '';
      const hasParens = /[()（）]/u.test(fullText);

      const longButtons: string[] = [];
      for (const btn of root.querySelectorAll('button')) {
        if (btn.classList.contains('proto-draft-btn')) continue;
        const label = (btn.textContent ?? '').replace(/\s+/gu, ' ').trim();
        if (label.length > 8) {
          longButtons.push(label);
        }
      }

      const longParagraphs: string[] = [];
      for (const p of root.querySelectorAll('p')) {
        const text = (p.textContent ?? '').replace(/\s+/gu, ' ').trim();
        if (text.length > 60) {
          longParagraphs.push(text);
        }
      }

      const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
      return {
        ok: true,
        isThreeColumns,
        hasParens,
        longButtons,
        longParagraphs,
        docOverflow,
      };
    });
    expect(layoutAndCopy.ok).toBe(true);
    expect(layoutAndCopy.isThreeColumns).toBe(true);
    expect(layoutAndCopy.hasParens).toBe(false);
    expect(layoutAndCopy.longButtons).toEqual([]);
    expect(layoutAndCopy.longParagraphs).toEqual([]);
    expect(layoutAndCopy.docOverflow).toBe(false);

    // 2. 通过 API 准备一个待修复黄灯草案（缺 --psb-* + 多余空注释）以测试黄灯 -> 自动修复 -> 绿灯
    const fixInitRes = await apiPost<{ ok: boolean }>(request, '/api/ai/prototypes/init', {
      id: 'fix-demo',
      title: '待修草案',
      html: '<section data-slot="root"><h2>{{text.heading}}</h2></section>',
      css: '/*   */\n.psb-proto-card { padding: 12px; }\n',
      script: 'export function init({ root }) { root.dataset.ready = "true"; }\n',
    });
    expect(fixInitRes.ok).toBe(true);

    // 3. 在 UI 点击「新建原型」创建默认草案 proto-draft-1
    await page.locator('[data-psb="proto-new-btn"]').click();
    const draftBtn = page.locator('[data-psb="proto-draft-proto-draft-1"]');
    await expect(draftBtn).toBeVisible();
    await draftBtn.click();

    // 4. 校验隔离 iframe（sandbox="allow-scripts"）渲染真实 --psb-* 令牌与随机 nonce 严格 CSP
    const iframeEl = page.locator('[data-psb="proto-preview-iframe"]');
    await expect(iframeEl).toBeVisible();
    await expect(iframeEl).toHaveAttribute('sandbox', 'allow-scripts');

    const previewSrc = await iframeEl.getAttribute('src');
    expect(previewSrc).toContain('/api/ai/prototypes/proto-draft-1/preview');
    const previewHttpRes = await request.get(previewSrc!, {
      headers: { 'x-psb-token': studioToken },
    });
    expect(previewHttpRes.status()).toBe(200);
    const cspHeader = previewHttpRes.headers()['content-security-policy'] ?? '';
    expect(cspHeader).toMatch(/script-src 'nonce-[0-9a-f]+' blob:/u);
    expect(cspHeader).not.toMatch(/script-src[^;]*unsafe-inline/u);

    const frame = page.frameLocator('[data-psb="proto-preview-iframe"]');
    await expect(frame.locator('#psb-proto-root')).toBeVisible();
    const darkTokens = await frame.locator(':root').evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        bg: style.getPropertyValue('--psb-bg').trim(),
        ink: style.getPropertyValue('--psb-ink').trim(),
        tone: el.getAttribute('data-tone'),
        motion: el.getAttribute('data-motion'),
      };
    });
    expect(darkTokens.bg).not.toBe('');
    expect(darkTokens.ink).not.toBe('');
    expect(darkTokens.tone).toBe('dark');
    expect(darkTokens.motion).toBe('normal');

    // 5. 切换 桌面/手机、暗房/纸白、正常动效/减弱动效、换图
    await page.locator('[data-psb="proto-viewport-mobile"]').click();
    await expect(page.locator('[data-psb="proto-stage-frame"]')).toHaveClass(/is-mobile/u);
    await page.locator('[data-psb="proto-viewport-desktop"]').click();
    await expect(page.locator('[data-psb="proto-stage-frame"]')).not.toHaveClass(/is-mobile/u);

    await page.locator('[data-psb="proto-tone-light"]').click();
    await expect(page.locator('[data-psb="proto-stage-frame"]')).toHaveClass(/is-light/u);
    await expect(frame.locator('html')).toHaveAttribute('data-tone', 'light');
    await page.locator('[data-psb="proto-tone-dark"]').click();
    await expect(frame.locator('html')).toHaveAttribute('data-tone', 'dark');

    await page.locator('[data-psb="proto-motion-reduced"]').click();
    await expect(frame.locator('#psb-proto-root')).toHaveAttribute('data-motion', 'reduced');
    await page.locator('[data-psb="proto-motion-normal"]').click();
    await expect(frame.locator('#psb-proto-root')).toHaveAttribute('data-motion', 'normal');

    await page.locator('[data-psb="proto-swap-photo"]').click();
    await expect(iframeEl).toHaveAttribute('src', /photoSeed=1/u);
    await expect(frame.locator('#psb-proto-root')).toHaveAttribute('data-photo-seed', '1');
    await expect(frame.locator('#psb-proto-root img').first()).toHaveAttribute(
      'src',
      /^data:image\//u,
    );

    // 6. 先切到 fix-demo 验证黄灯 -> 自动修复 -> 绿灯
    await page.locator('[data-psb="proto-draft-fix-demo"]').click();
    await page.locator('[data-psb="proto-run-check"]').click();
    await expect(page.locator('[data-psb="proto-lamp"]')).toHaveAttribute('data-verdict', 'yellow');
    await page.locator('[data-psb="proto-auto-fix"]').click();
    await expect(page.locator('[data-psb="proto-lamp"]')).toHaveAttribute('data-verdict', 'green');
    await expect(page.locator('[data-psb="proto-feedback"]')).toContainText('已完成确定性修复');

    // 7. 切回默认新建草案 proto-draft-1，运行「规范检查」应为绿灯，再「转为正式」进提案箱并采纳
    await draftBtn.click();
    await page.locator('[data-psb="proto-run-check"]').click();
    await expect(page.locator('[data-psb="proto-lamp"]')).toHaveAttribute('data-verdict', 'green');
    await expect(page.locator('[data-psb="proto-clean-pass"]')).toHaveCount(0);

    const stateRes = await request.get('/api/state', {
      headers: { 'x-psb-token': studioToken },
    });
    const stateJson = (await stateRes.json()) as {
      ok: boolean;
      value?: { root: string; project: { schemaVersion: number } };
    };
    expect(stateJson.value?.root, JSON.stringify(stateJson)).toBe(v2Root);
    expect(stateJson.value?.project.schemaVersion, JSON.stringify(stateJson)).toBe(2);

    const promoteResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/ai/prototypes/proto-draft-1/promote') &&
        res.request().method() === 'POST',
    );
    await page.locator('[data-psb="proto-promote-btn"]').click();
    const promoteRes = await promoteResPromise;
    const promoteJson = (await promoteRes.json()) as {
      ok: boolean;
      value?: { proposalId?: string };
    };
    expect(promoteJson, JSON.stringify(promoteJson)).toMatchObject({ ok: true });
    const promoteProposalId = promoteJson.value?.proposalId;
    expect(typeof promoteProposalId).toBe('string');
    await expect(page.locator('[data-psb="proto-feedback"]')).toContainText('已进入提案箱等待确认');
    await expect(draftBtn.locator('.proto-status-tag')).toHaveAttribute('data-status', 'staged');
    expect(existsSync(join(v2Root, 'blocks', 'proto-draft-1'))).toBe(false);

    // 在打开 ProposalsDrawer 之前，同源原型工坊 iframe 应保持零控制台与零页面报错
    expect(consoleErrors).toEqual([]);

    // 打开 ProposalsDrawer 并采纳转正提案
    await page.locator('[data-psb="proto-open-proposals"]').click();
    const drawer = page.locator('[data-psb="proposals-drawer"]');
    await expect(drawer).toBeVisible();
    const promoteRow = drawer.locator(`[data-psb="proposal-item-${promoteProposalId}"]`);
    await expect(promoteRow).toBeVisible();
    await promoteRow.click();
    const promoteApplyPromise = page.waitForResponse(
      (res) => res.url().includes('/apply') && res.request().method() === 'POST',
    );
    await drawer.locator('[data-psb="proposal-apply-btn"]').click();
    const promoteApplyRes = await promoteApplyPromise;
    expect(await promoteApplyRes.json()).toMatchObject({ ok: true });
    await expect(promoteRow).toContainText('已采纳');
    await drawer.locator('[data-psb="proposals-close"]').click();
    await expect(drawer).toHaveCount(0);

    // 验证 blocks/proto-draft-1/1.0.0/ 已落盘且草案状态变为「已转正」
    expect(existsSync(join(v2Root, 'blocks', 'proto-draft-1', '1.0.0', 'block.json'))).toBe(true);
    expect(existsSync(join(v2Root, 'blocks', 'proto-draft-1', '1.0.0', 'index.html'))).toBe(true);
    expect(existsSync(join(v2Root, 'blocks', 'proto-draft-1', '1.0.0', 'style.css'))).toBe(true);

    // 8. 点击「加入首页」并在提案箱采纳，确认首页文件纳入该自定义板块
    const mountResPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/ai/prototypes/proto-draft-1/mount-home') &&
        res.request().method() === 'POST',
    );
    await page.locator('[data-psb="proto-mount-home"]').click();
    const mountRes = await mountResPromise;
    const mountJson = (await mountRes.json()) as {
      ok: boolean;
      value?: { proposalId?: string };
    };
    expect(mountJson, JSON.stringify(mountJson)).toMatchObject({ ok: true });
    const mountProposalId = mountJson.value?.proposalId;
    expect(typeof mountProposalId).toBe('string');
    await expect(page.locator('[data-psb="proto-feedback"]')).toContainText('已进入提案箱等待确认');
    await page.locator('[data-psb="proto-open-proposals"]').click();
    await expect(drawer).toBeVisible();
    const mountRow = drawer.locator(`[data-psb="proposal-item-${mountProposalId}"]`);
    await expect(mountRow).toBeVisible();
    await mountRow.click();
    const mountApplyPromise = page.waitForResponse(
      (res) => res.url().includes('/apply') && res.request().method() === 'POST',
    );
    await drawer.locator('[data-psb="proposal-apply-btn"]').click();
    const mountApplyRes = await mountApplyPromise;
    expect(await mountApplyRes.json()).toMatchObject({ ok: true });
    await expect(mountRow).toContainText('已采纳');
    await drawer.locator('[data-psb="proposals-close"]').click();
    await expect(drawer).toHaveCount(0);

    const homeContent = await readFile(
      join(v2Root, 'content', 'pages', `${HOME_PAGE_ID}.md`),
      'utf8',
    );
    expect(homeContent).toContain('proto-draft-1');

    // ProposalsDrawer 的 srcDoc 对比 iframe 刻意采用 sandbox="allow-same-origin"（不开启 allow-scripts），忽略该预期提示
    const unexpectedConsoleErrors = consoleErrors.filter(
      (msg) => !msg.includes("Blocked script execution in 'about:srcdoc'"),
    );
    expect(unexpectedConsoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
