/**
 * 视觉回归的公共截图稳定辅助函数（`waitForStablePixels` / `expectScreenshot`）。
 *
 * 等待只用可观察状态（字体就绪、图片 decode），不用 `waitForTimeout` 当同步原语；
 * 截图参数在 `tests/configs/playwright.visual.config.ts` 统一。
 */
import { expect, type Page } from '@playwright/test';

/** 截图前等字体与所有 `<img>` 解码完成；失败图不阻塞截图。 */
export async function waitForStablePixels(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // 先逐屏滚到底再回顶：loading="lazy" 的图停在浏览器懒加载距离阈值之外时
    // 永远不会触发加载，`decode()` 会一直 pending（U1 实测：home 在 390 视口
    // 页高 5024px，最后两张图 y≈3886/4400 出阈值，本函数挂死 120s）。滚动一遍
    // 把全页图片都拉进加载，回顶后截图；对短页是惰性无操作，像素不变。
    const step = window.innerHeight;
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images, (image) => image.decode().catch(() => undefined)),
    );
  });
}

/**
 * 固定视口截图。iframe 内容随公开站版式变化（B2），统一遮罩；无 iframe 时
 * 空 locator 也安全。
 */
export async function expectScreenshot(page: Page, name: string): Promise<void> {
  await waitForStablePixels(page);
  await expect(page).toHaveScreenshot(name, {
    mask: [page.locator('iframe')],
  });
}
