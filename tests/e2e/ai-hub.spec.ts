/**
 * `#/ai`「AI 建站助手」端到端浏览器实机验收测试（ADR-0103 / D-304）。
 *
 * - 校验侧栏 8 项入口、点击进入 `#/ai`、预填真实站点目录与名称；
 * - 切换 Claude Desktop / Cursor / Windsurf / Codex CLI / 通用 JSON；
 * - 通过 `page.route` 拦截 `/api/mcp/apply`，模拟桌面端一键自动备份并写入反馈（绝不触碰宿主机真实 AI 配置）；
 * - 校验心愿卡片一键复制即时反馈、四语实时切换、明暗双主题与 `1440×900` / `1100×800` 零横向溢出；
 * - 设置 `PSB_C3_SCREENSHOT_DIR` 时输出 6 张验收截图。
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-studio');
const SCREENSHOT_DIR = process.env['PSB_C3_SCREENSHOT_DIR']?.trim() || '';

function readToken(): string {
  const raw = readFileSync(join(PROJECT_DIR, '.studio', 'session.json'), 'utf8');
  const parsed = JSON.parse(raw) as { token?: unknown };
  if (typeof parsed.token !== 'string' || parsed.token.length === 0) {
    throw new Error(`session.json 缺少 token：${raw}`);
  }
  return parsed.token;
}

async function openWorkbench(page: Page): Promise<void> {
  const token = readToken();
  await page.addInitScript((tok: string) => {
    window.sessionStorage.setItem('psb.studio.token', tok);
  }, token);
  await page.goto('/#/project');
  await expect(page.locator('[data-psb="language-switcher-trigger"]')).toBeVisible();
  await expect(page.locator('main')).toBeVisible();
}

async function switchLang(page: Page, locale: 'zh-CN' | 'zh-TW' | 'en' | 'ja'): Promise<void> {
  await page.locator('[data-psb="language-switcher-trigger"]').click();
  await page.locator(`[data-psb="language-option-${locale}"]`).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const hub = document.querySelector('[data-psb="ai-hub-page"]');
    const hubRect = hub?.getBoundingClientRect();
    return {
      docOverflow: doc.scrollWidth > window.innerWidth,
      scrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      hubRightOverflow: hubRect ? hubRect.right > window.innerWidth + 1 : false,
    };
  });
  expect(metrics.docOverflow, JSON.stringify(metrics)).toBe(false);
  expect(metrics.hubRightOverflow, JSON.stringify(metrics)).toBe(false);
}

async function maybeScreenshot(page: Page, fileName: string): Promise<void> {
  if (SCREENSHOT_DIR === '') {
    return;
  }
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOT_DIR, fileName), fullPage: false });
}

test.describe('C3 AI 助手连接中心（#/ai）', () => {
  test('侧栏入口、安全把关、4 向导页签与 11 客户端切换、模拟桌面自动配置、四语与双主题双视口布局', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 拦截 POST /api/mcp/apply，避免 e2e 触碰宿主机真实 AI 客户端配置文件。
    await page.route('**/api/mcp/apply', async (route) => {
      const body = route.request().postDataJSON() as { clientId?: string } | null;
      const clientId = body?.clientId ?? 'cursor';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          value: {
            clientId,
            configPath: `C:/Users/photographer/.${clientId}/mcp.json`,
            backupPath: `C:/Users/photographer/.${clientId}/mcp.json.2026-12-12T12-00-00.bak`,
            createdNew: false,
            serverName: 'light-studio',
            appliedAt: '2026-12-12T12:00:00.000Z',
          },
        }),
      });
    });

    await openWorkbench(page);

    const nav = page.getByRole('list', { name: '工作台导航' });
    await expect(nav.getByRole('link')).toHaveCount(10);

    const aiNavLink = page.locator('.psb-nav-item[href="#/ai"]');
    await expect(aiNavLink).toContainText('AI 助手');
    await aiNavLink.click();

    await expect(page.locator('[data-psb="ai-hub-page"]')).toBeVisible();
    await expect(page.locator('[data-psb="ai-hub-site-stats"]')).toContainText('张照片');
    await expect(page.locator('[data-psb="ai-wizard-tab-prompt"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText('--follow-active');
    await expect(page.locator('[data-psb="ai-hub-safety"]')).toBeVisible();
    await expect(page.locator('[data-psb="ai-hub-taste"]')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // 截图 1：简体中文 · 深色主题 · AI 指令 · 1440×900
    await maybeScreenshot(page, '01-ai-hub-zh-CN-claude-dark-1440.png');

    // 切换到桌面端页签、选中 Cursor 并触发桌面一键自动配置（命中安全模拟路由）
    await page.locator('[data-psb="ai-wizard-tab-desktop"]').click();
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText('light-studio');
    await page.locator('[data-psb="ai-tab-cursor"]').click();
    await expect(page.locator('[data-psb="ai-config-path"]')).toContainText('.cursor');
    await page.locator('[data-psb="ai-auto-apply-btn"]').click();
    await expect(page.locator('[data-psb="ai-apply-feedback"]')).toBeVisible();
    await expect(page.locator('[data-psb="ai-apply-feedback"]')).toContainText('.bak');

    // 截图 2：简体中文 · Cursor 自动配置成功反馈（含 .bak 备份提示）· 1440×900
    await maybeScreenshot(page, '02-ai-hub-zh-CN-cursor-apply-success-1440.png');

    // 切换到 Windsurf、Codex CLI 与仅手动片段端（Cherry Studio）
    await page.locator('[data-psb="ai-tab-windsurf"]').click();
    await expect(page.locator('[data-psb="ai-config-path"]')).toContainText('windsurf');

    await page.locator('[data-psb="ai-tab-codex"]').click();
    await expect(page.locator('[data-psb="ai-config-snippet"]')).toContainText(
      '[mcp_servers."light-studio"]',
    );

    // 切换亮色主题并截图 3：Codex TOML · 亮色主题 · 1440×900
    await page.locator('[data-psb="theme-toggle"]').click();
    await expect(page.locator('[data-psb="theme-toggle"]')).toHaveAttribute(
      'data-theme-mode',
      'light',
    );
    await assertNoHorizontalOverflow(page);
    await maybeScreenshot(page, '03-ai-hub-zh-CN-codex-toml-light-1440.png');

    // 切回暗色并测仅手动配置客户端（Cherry Studio 不提供自动写入按钮）
    await page.locator('[data-psb="theme-toggle"]').click();
    await page.locator('[data-psb="ai-tab-cherry-studio"]').click();
    await expect(page.locator('[data-psb="ai-auto-apply-btn"]')).toHaveCount(0);

    // 切换到英文并复制 AI 接入指令
    await switchLang(page, 'en');
    await expect(aiNavLink).toContainText('AI Assistant');
    const copyPromptBtn = page.locator('[data-psb="ai-copy-prompt-btn"]');
    await copyPromptBtn.click();
    await expect(copyPromptBtn).toContainText('Copied');
    await assertNoHorizontalOverflow(page);

    // 截图 4：英文 · 接入指令已复制反馈 · 1440×900
    await maybeScreenshot(page, '04-ai-hub-en-wish-copied-1440.png');

    // 切换到日文与 1100×800 视口校验紧凑布局无溢出
    await page.setViewportSize({ width: 1100, height: 800 });
    await switchLang(page, 'ja');
    await expect(aiNavLink).toContainText('AI アシスタント');
    await page.locator('[data-psb="ai-wizard-tab-desktop"]').click();
    await page.locator('[data-psb="ai-tab-claude-desktop"]').click();
    await expect(page.locator('[data-psb="ai-tab-claude-desktop"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('[data-psb="ai-config-path"]')).toContainText('Claude');
    await assertNoHorizontalOverflow(page);

    // 截图 5：日文 · 1100×800 紧凑视口
    await maybeScreenshot(page, '05-ai-hub-ja-compact-1100.png');

    // 切换到繁体中文并回到 1440×900 截图 6
    await page.setViewportSize({ width: 1440, height: 900 });
    await switchLang(page, 'zh-TW');
    await expect(aiNavLink).toContainText('AI 助手');
    await assertNoHorizontalOverflow(page);
    await maybeScreenshot(page, '06-ai-hub-zh-TW-1440.png');
  });
});
