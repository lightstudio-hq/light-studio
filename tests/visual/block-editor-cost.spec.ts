/**
 * W16 S6 性价比阶段·C 域视觉基线（全部为新基线，s6-cost-* 前缀）：
 * - S6C-VIS-03：无 layout 键旧形态页的只读摘要态（先跑：它要在 VIS-02 删除该页之前）；
 * - S6C-VIS-01：组合选择器（装好「测试双板块」后的板块编辑器整页态）；
 * - S6C-VIS-02：清空必需内容绑定 → 保存 → 预览失败，诊断行 + 失效字段组。
 *
 * 前提实测（证据 JSON premiseCheck）：v2 项目里只要存在一个无 layout 键的页面，
 * 任何 v2 页的保存都会被 loadBlockSource 整体拒收（block-source.ts 的
 * layout expected blocks / received v1）。所以 VIS-02 在保存前用产品自己的删除
 * 流程（行菜单 → 删除页面 → 确认删除）移走旧形态页；E2E-02 与 VIS-03 仍覆盖
 * 该页的只读行为。测试顺序即执行顺序：VIS-03 必须先于 VIS-01/02。
 *
 * 视口沿用既有编辑器视觉基线的 1366×900（同 Desktop Chrome 项目设备，不自建
 * 设备）；阈值沿用配置里的 maxDiffPixelRatio 0.001。
 */
import { expect, test } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const LEGACY_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E6K';
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';

test('S6C-VIS-03 layout-less legacy page read-only summary state', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/#/pages/' + LEGACY_PAGE_ID);
  await expect(
    page.getByText('旧版本站点仅支持兼容只读与预览构建；如需使用新版板块编辑器，请新建 v2 站点。', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page).toHaveScreenshot('s6-cost-legacy-summary-1366.png');
});

test('S6C-VIS-01/02 composition installed state and failed-save diagnostic state', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/#/pages/' + HOME_PAGE_ID);
  await expect(page.getByTestId('block-editor')).toBeVisible();
  await page.getByRole('button', { name: '添加组合', exact: true }).click();
  const rows = page.locator('.psb-block-select');
  await expect(rows).toHaveCount(2);
  await expect(page).toHaveScreenshot('s6-cost-composition-installed-1366.png');

  // 保存前先移走旧形态页（存在它会整体拒收 v2 保存，见文件头前提）。
  // 草稿未保存的离开确认一律接受（回来自重装组合即可）。
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto('/#/pages');
  await expect(page.getByRole('table', { name: '页面', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '更多操作：旧版页面', exact: true }).click();
  await page.locator('[data-psb=page-delete]').click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByText('旧版页面', { exact: true })).toHaveCount(0);

  await page.goto('/#/pages/' + HOME_PAGE_ID);
  await expect(page.getByTestId('block-editor')).toBeVisible();
  await page.getByRole('button', { name: '添加组合', exact: true }).click();
  await expect(rows).toHaveCount(2);
  // 清空首块的必需内容绑定后保存并触发预览失败（既有 e2e 尾段同流程）。
  const inspector = page.getByRole('region', { name: '检查器', exact: true });
  await rows.last().click();
  await selectUiOption(
    page,
    inspector.getByRole('combobox', { name: '内容绑定', exact: true }),
    'works',
  );
  await inspector.getByLabel('content', { exact: true }).selectOption([WORK_ID]);
  await rows.first().click();
  await selectUiOption(
    page,
    inspector.getByRole('combobox', { name: '内容绑定', exact: true }),
    'works',
  );
  await inspector.getByLabel('content', { exact: true }).selectOption([WORK_ID]);
  await rows.first().click();
  await selectUiOption(
    page,
    inspector.getByRole('combobox', { name: '内容绑定', exact: true }),
    '',
  );
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('已保存', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '预览', exact: true }).click();
  const problem = page.getByTestId('block-diagnostic').first();
  await expect(problem).toBeVisible({ timeout: 60_000 });
  await problem.click();
  await expect(page.locator('fieldset[aria-invalid="true"]').first()).toBeFocused();
  // 主内容区是内部滚动容器（fullPage 拼不了它）：把视口拉高并复位所有滚动位置，
  // 让页首的诊断行与检查器里的失效字段组同框。
  await page.setViewportSize({ width: 1366, height: 1600 });
  await page.evaluate(() => {
    const reset = (element: Element): void => {
      if (element.scrollTop > 0) element.scrollTop = 0;
    };
    reset(document.scrollingElement ?? document.documentElement);
    document.querySelectorAll('*').forEach(reset);
  });
  await expect(page.locator('fieldset[aria-invalid="true"]').first()).toBeFocused();
  await expect(page).toHaveScreenshot('s6-cost-diagnostic-1366.png');
});
