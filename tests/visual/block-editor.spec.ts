import { expect, test } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

test('block editor empty, populated, narrow and real mobile preview states', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/#/pages/01JD8Q2W3X4Y5Z6A7B8C9D0E3H');
  await expect(page.getByTestId('block-editor')).toBeVisible();
  await page.route('**/api/blocks', (route) =>
    route.fulfill({ json: { ok: true, value: { families: [] } } }),
  );
  await page.route('**/api/compositions', (route) =>
    route.fulfill({ json: { ok: true, value: { families: [] } } }),
  );
  await page.reload();
  await expect(page.getByText('尚无可用板块', { exact: true })).toBeVisible();
  await expect(page.getByText('尚无可用组合', { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('s6-editor-empty-1366.png');
  await page.unroute('**/api/blocks');
  await page.unroute('**/api/compositions');
  await page.reload();
  await page.getByRole('button', { name: '添加组合', exact: true }).click();
  const rows = page.locator('.psb-block-select');
  await expect(rows).toHaveCount(2);
  for (let index = 0; index < 2; index += 1) {
    await rows.nth(index).click();
    const inspector = page.getByRole('region', { name: '检查器', exact: true });
    await selectUiOption(
      page,
      inspector.getByRole('combobox', { name: '内容绑定', exact: true }),
      'works',
    );
    await inspector
      .getByLabel('content', { exact: true })
      .selectOption(['01JD8Q2W3X4Y5Z6A7B8C9D0E2G']);
  }
  await rows.first().click();
  await expect(page).toHaveScreenshot('s6-editor-populated-1366.png');
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page).toHaveScreenshot('s6-editor-narrow-900.png', { fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('button', { name: '预览', exact: true }).click();
  await expect(page.frameLocator('iframe').locator('[data-block-instance]')).toHaveCount(2, {
    timeout: 60_000,
  });
  const frame = page.locator('iframe');
  await frame.evaluate((element) => {
    element.style.width = '390px';
    element.style.height = '600px';
  });
  await expect(page.frameLocator('iframe').locator('img').first()).toBeVisible();
  await expect(frame).toHaveScreenshot('s6-real-preview-mobile-390.png');
});
