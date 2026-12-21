/**
 * S2 页面基线：总览（正常 / 空）、素材库（默认 / 选中 / 1120 / 900）、导入
 * （扫描后 / 摘要）。
 *
 * 空态不改夹具：只在浏览器侧把 `/api/state` 的计数与明细改成空，服务与盘上
 * 内容不动（测试只写 `tests/.tmp/**`）。导入用的三张图在用例里生成，最小合法
 * PNG + 尾料保证指纹互不相同。
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expectScreenshot, openStudio, openStudioRoute, resetVisualProject } from './helpers.js';

const IMPORT_SOURCE_DIR = join(process.cwd(), 'tests', '.tmp', 'visual-import-src');

test.beforeEach(() => {
  resetVisualProject();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function openLibrary(page: Page): Promise<void> {
  await openStudioRoute(page, 'library');
  await expect(page.getByRole('heading', { name: '素材库' })).toBeVisible();
  await expect(page.getByText('共 11 份素材')).toBeVisible();
  // 等 11 张缩略图都拿到 object URL；decode() 由 expectScreenshot 统一等。
  await expect(page.locator('[data-psb="asset-card"][data-image="ready"]')).toHaveCount(11);
}

test('总览基线：1366×900', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openStudio(page);
  await expect(page.locator('.psb-overview-recent img')).toHaveCount(11);
  await expectScreenshot(page, 'project-1366x900.png');
});

test('总览基线：1366×900 空态', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    // 成功信封是 `{ ok: true, value: StatePayload }`，要改的是 value 里的投影。
    const envelope = (await response.json()) as {
      readonly ok?: unknown;
      readonly value?: Record<string, unknown>;
    };
    if (envelope.ok !== true) {
      await route.fulfill({ response });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...envelope,
        value: {
          ...envelope.value,
          counts: { pages: 0, works: 0, collections: 0, assets: 0 },
          works: [],
          pages: [],
          assets: [],
          collections: [],
        },
      }),
    });
  });
  await page.setViewportSize({ width: 1366, height: 900 });
  await openStudio(page);
  await expect(page.getByText('还没有素材')).toBeVisible();
  await expectScreenshot(page, 'project-1366x900-empty.png');
});

test('素材库基线：1366×900', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openLibrary(page);
  await expectScreenshot(page, 'library-1366x900.png');
});

test('素材库基线：1366×900 选中两张', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await openLibrary(page);
  await page.getByRole('checkbox', { name: '选择「山径 01」' }).check();
  await page.getByRole('checkbox', { name: '选择「山径 02」' }).check();
  await expect(page.locator('[data-psb="asset-card"][data-selected="true"]')).toHaveCount(2);
  await expect(page.getByText('已选 2 张')).toBeVisible();
  await expectScreenshot(page, 'library-1366x900-selected.png');
});

test('素材库基线：1120×900', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 900 });
  await openLibrary(page);
  await expectScreenshot(page, 'library-1120x900.png');
});

test('素材库基线：900×600', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openLibrary(page);
  await expectScreenshot(page, 'library-900x600.png');
});

test('导入基线：扫描后与完成摘要（1366×900）', async ({ page }) => {
  mkdirSync(IMPORT_SOURCE_DIR, { recursive: true });
  writeFileSync(
    join(IMPORT_SOURCE_DIR, 'visual-a.png'),
    Buffer.concat([PNG, Buffer.from('visual-a')]),
  );
  writeFileSync(
    join(IMPORT_SOURCE_DIR, 'visual-b.png'),
    Buffer.concat([PNG, Buffer.from('visual-b')]),
  );
  writeFileSync(
    join(IMPORT_SOURCE_DIR, 'visual-c.png'),
    Buffer.concat([PNG, Buffer.from('visual-c')]),
  );

  await page.setViewportSize({ width: 1366, height: 900 });
  await openStudioRoute(page, 'import');
  await expect(page.getByRole('heading', { name: '导入照片' })).toBeVisible();

  await page.getByRole('textbox', { name: '照片目录' }).fill(IMPORT_SOURCE_DIR);
  await page.getByRole('button', { name: '扫描目录' }).click();
  await expect(page.getByText('目录里共 3 个图片文件，可导入 3 张。')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-psb="import-queue-thumb"]')).toHaveCount(3);
  await expectScreenshot(page, 'import-1366x900-scanned.png');

  // 新图默认全选 + 建作品默认开：直接应用，摘要留在本页。
  await expect(page.getByText('已选 3 张')).toBeVisible();
  await page.getByRole('button', { name: '导入所选' }).click();
  await expect(page.getByRole('status')).toHaveText('导入完成：新增 3 张，跳过 0 张。', {
    timeout: 60_000,
  });
  // 重扫后勾选清空、三行标「已导入」；等这个可观察状态落定再截图。
  await expect(page.locator('.psb-import-dock-count')).toHaveText('已选 0 张', {
    timeout: 30_000,
  });
  await expect(page.locator('[data-psb="import-queue-row"][data-status="done"]')).toHaveCount(3);
  await expectScreenshot(page, 'import-1366x900-summary.png');
});
