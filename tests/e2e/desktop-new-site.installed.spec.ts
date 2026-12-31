import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron, chromium, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { selectUiOption } from '../support/select-option.js';

const executablePath = process.env.PSB_INSTALLED_CANDIDATE ?? '';
const navigation = (page: Page, name: string) =>
  page.getByRole('list', { name: '工作台导航' }).getByRole('link', { name, exact: true });

test.skip(executablePath === '', '设置 PSB_INSTALLED_CANDIDATE 为本轮 NSIS 安装后的主程序路径');

async function openApp(userData: string, site: string): Promise<ElectronApplication> {
  return _electron.launch({
    executablePath,
    env: { ...process.env, PSB_DESKTOP_USER_DATA: userData, PSB_DESKTOP_E2E_PICK_DIR: site },
  });
}

async function savePage(page: Page): Promise<void> {
  const response = page.waitForResponse((item) => item.url().endsWith('/api/save'));
  await page.locator('[data-psb="save-page"]').click();
  const result: unknown = await (await response).json();
  expect(result).toMatchObject({ ok: true });
  await expect(page.getByText(/^已保存/u)).toBeVisible();
  await expect(page.getByTestId('builder-preview-building')).toHaveCount(0, { timeout: 60_000 });
}

async function exportSite(page: Page, root: string, portfolio: boolean): Promise<string> {
  await navigation(page, '发布').click();
  await expect(page.getByRole('heading', { name: '预览与发布', exact: true })).toBeVisible();
  await page.locator('[data-psb="preview-build-btn"]').click();
  await expect(page.locator('.psb-preview-status')).toContainText('预览已更新');
  const preview = page.frameLocator('iframe.psb-preview-frame');
  await expect(preview.getByRole('heading', { name: '我的摄影档案', level: 1 })).toBeVisible();
  if (portfolio) {
    await expect(preview.getByText('把城市和远方留下', { exact: true })).toBeVisible();
    await preview
      .locator('main')
      .getByRole('link', { name: /街头纪实/u })
      .click();
    await expect(preview.getByRole('heading', { name: '城市漫游', level: 1 })).toBeVisible();
    await preview.locator('main figure').filter({ hasText: 'Photo1' }).locator('img').click();
    await expect(preview.locator('.psb-lb-overlay.is-open')).toBeVisible();
    const workLink = preview.locator('.psb-lb-work-link');
    await expect(workLink).toBeVisible();
    await expect(workLink).toHaveAttribute('href', /\/index\.html$/u);
    await workLink.evaluate((link: HTMLAnchorElement) => link.click());
    await expect(preview.locator('main img')).toHaveCount(1);
  }
  await page.getByTestId('publish-button').click();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByTestId('publish-success')).toBeVisible();
  await page.getByTestId('check-export-site').click();
  await expect(page.getByTestId('check-export-result')).toContainText('导出成品检查通过');
  const response = page.waitForResponse((item) => item.url().endsWith('/api/export'));
  await page.getByTestId('export-zip').click();
  const outcome = (await (await response).json()) as { ok: boolean; value: { out: string } };
  expect(outcome.ok).toBe(true);
  const unpacked = join(root, 'unpacked');
  mkdirSync(unpacked);
  execFileSync('tar.exe', ['-xf', outcome.value.out, '-C', unpacked]);
  return unpacked;
}

for (const template of ['blank', 'swiss-editorial-portfolio']) {
  test(`实际安装候选 ${template} 从空目录到离线 ZIP`, async ({ browserName }, info) => {
    const root = mkdtempSync(join(tmpdir(), 'psb-installed-site-template-'));
    const site = join(root, 'site');
    const userData = join(root, 'profile');
    const photos = join(root, 'photos');
    mkdirSync(site);
    mkdirSync(photos);
    const originals = join('tests', 'fixtures', 'typical', 'assets', 'originals');
    readdirSync(originals)
      .filter((file) => file.endsWith('.png'))
      .slice(0, 4)
      .forEach((file, i) => {
        cpSync(join(originals, file), join(photos, `Photo${i + 1}.png`));
      });
    const portfolio = template !== 'blank';
    let app = await openApp(userData, site);
    try {
      const launcher = await app.firstWindow({ timeout: 120_000 });
      await launcher.locator(`[data-template="${template}"]`).click();
      await expect(launcher.locator('#site-template')).toHaveValue(template);
      await launcher.locator('#site-name').fill('我的摄影档案');
      const [page] = await Promise.all([
        app.waitForEvent('window', { timeout: 180_000 }),
        launcher.getByRole('button', { name: /新建站点/u }).click(),
      ]);
      await expect(page).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
      await expect(page.getByRole('list', { name: '工作台导航' })).toBeVisible({
        timeout: 120_000,
      });
      if (portfolio) {
        await navigation(page, '导入照片').click();
        await expect(page.getByRole('heading', { name: '导入照片', exact: true })).toBeVisible();
        await page
          .locator('.imp-hidden-input')
          .setInputFiles(
            ['Photo1.png', 'Photo2.png', 'Photo3.png', 'Photo4.png'].map((n) => join(photos, n)),
          );
        await expect(page.getByRole('checkbox', { name: 'Photo4.png' })).toBeVisible();
        const imported = page.waitForResponse((item) => item.url().endsWith('/api/import/apply'));
        await page.getByRole('button', { name: '开始导入', exact: true }).click();
        expect(await (await imported).json()).toMatchObject({ ok: true });
        await expect.poll(() => readdirSync(join(site, 'assets', 'originals')).length).toBe(4);

        await navigation(page, '照片与作品').click();
        await page.locator('[data-psb="media-tab-raw"]').click();
        const checkLibraryPhoto = async (photoTitle: string): Promise<void> => {
          const card = page.locator('[data-psb="media-tile"]').filter({
            has: page.locator('.media-tile-title', {
              hasText: new RegExp(`^${photoTitle}$`, 'u'),
            }),
          });
          await card.hover();
          await card.locator('[data-psb="media-tile-check"]').click();
        };
        await checkLibraryPhoto('Photo1');
        await checkLibraryPhoto('Photo2');
        await page.locator('[data-psb="batch-create-singles"]').click();
        await expect(page.locator('[data-psb="media-batch-dock"]')).toBeHidden();
        await checkLibraryPhoto('Photo3');
        await checkLibraryPhoto('Photo4');
        await page.locator('[data-psb="batch-create-series"]').click();
        const seriesModal = page.locator('[data-psb="create-series-modal"]');
        await expect(seriesModal).toBeVisible();
        await seriesModal.locator('[data-psb="create-series-confirm"]').click();
        await expect(seriesModal).toBeHidden();
        await expect(page).toHaveURL(/#\/works\//u);

        await navigation(page, '合集管理').click();
        await expect(page.getByRole('tree', { name: '合集树' })).toBeVisible();
        const addToCollection = async (
          collectionName: string,
          workTitles: readonly RegExp[],
        ): Promise<void> => {
          await page
            .locator('[data-psb="collection-select"]')
            .filter({ hasText: collectionName })
            .click();
          await page.locator('[data-psb="collection-add-works"]').click();
          const picker = page.locator('[data-psb="collection-picker-dialog"]');
          await expect(picker).toBeVisible();
          for (const workTitle of workTitles) {
            await picker
              .locator('[data-psb="collection-assignment-card"]')
              .filter({ has: page.locator('.picker-work-name', { hasText: workTitle }) })
              .click();
          }
          await picker.locator('[data-psb="collection-assign-submit"]').click();
          await expect(picker).toBeHidden();
        };
        await addToCollection('街头纪实', [/^Photo1$/u, /^Photo2$/u]);
        await addToCollection('建筑与光', [/^未命名组照$/u, /^Photo1$/u]);

        await navigation(page, '页面').click();
        await page.locator('[data-psb="editor-left-tab-pages"]').click();
        await page
          .locator('[data-psb="editor-left-pages"] button.ed-tree-main')
          .filter({ has: page.locator('.ed-tree-name', { hasText: /^街头纪实$/u }) })
          .click();
        await page.locator('[data-psb="editor-right-tab-page"]').click();
        await page.locator('#page-editor-title').fill('城市漫游');
        await savePage(page);
        await page.locator('[data-psb="editor-preview-toggle"]').click();
        await expect(
          page
            .frameLocator('iframe.psb-preview-frame')
            .getByRole('heading', { name: '城市漫游', level: 1 }),
        ).toBeVisible();
        await page.locator('[data-psb="editor-preview-toggle"]').click();
      }
      if (portfolio) {
        await page.locator('[data-psb="editor-left-tab-pages"]').click();
        await page
          .locator('[data-psb="editor-left-pages"] button.ed-tree-main')
          .filter({ has: page.locator('.ed-tree-name', { hasText: /^首页$/u }) })
          .click();
      } else {
        await navigation(page, '页面').click();
      }
      await page.locator('[data-psb="editor-right-tab-page"]').click();
      await page.locator('#page-editor-title').fill('我的摄影档案');
      if (portfolio) {
        await page.locator('[data-psb="editor-left-tab-outline"]').click();
        const outline = page.locator('[data-psb="editor-left-outline"]');
        const inspector = page.locator('[data-psb="builder-inspector"]');
        await outline
          .locator('.outline-row')
          .filter({ has: page.locator('.outline-title', { hasText: /^幕帘切影分栏开场$/u }) })
          .click();
        const replacement = inspector.getByLabel('替换板块');
        await selectUiOption(page, replacement, { label: '画册卷目与精选导览入口' });
        await expect(
          outline.locator('.outline-row').filter({
            has: page.locator('.outline-title', { hasText: /^画册卷目与精选导览入口$/u }),
          }),
        ).toHaveCount(2);
        await selectUiOption(page, replacement, { label: '幕帘切影分栏开场' });
        await selectUiOption(
          page,
          inspector.getByRole('group', { name: '主标题', exact: true }).getByRole('combobox'),
          'text',
        );
        await inspector.getByRole('textbox', { name: 'title', exact: true }).fill('摄影作品集');
        await selectUiOption(
          page,
          inspector.getByRole('group', { name: '副标题/说明', exact: true }).getByRole('combobox'),
          'text',
        );
        await inspector
          .getByRole('textbox', { name: 'subtitle', exact: true })
          .fill('把城市和远方留下');
        await selectUiOption(
          page,
          inspector.getByRole('group', { name: 'featured *', exact: true }).getByRole('combobox'),
          'works',
        );
        await inspector.locator('[data-psb="open-picker-featured"]').click();
        const featuredPicker = page.locator('[data-psb="media-picker-dialog"]');
        await expect(featuredPicker).toBeVisible();
        await featuredPicker
          .locator('[data-psb="media-picker-grid"] button')
          .filter({ has: page.locator('.psb-bi-picker-card-title', { hasText: /^Photo1$/u }) })
          .click();
        await featuredPicker.locator('[data-psb="media-picker-done"]').click();
        await expect(featuredPicker).toBeHidden();
        await outline.getByRole('button', { name: '下移 幕帘切影分栏开场', exact: true }).click();
        await outline
          .locator('.outline-row')
          .filter({ has: page.locator('.outline-title', { hasText: /^画册卷目与精选导览入口$/u }) })
          .first()
          .click();
        await inspector.locator('[data-psb="open-picker-previews"]').click();
        const previewPicker = page.locator('[data-psb="media-picker-dialog"]');
        await expect(previewPicker).toBeVisible();
        await previewPicker
          .locator('[data-psb="media-picker-grid"] button')
          .filter({ has: page.locator('.psb-bi-picker-card-title', { hasText: /^Photo1$/u }) })
          .click();
        await previewPicker.locator('[data-psb="media-picker-done"]').click();
        await expect(previewPicker).toBeHidden();
      }
      await savePage(page);
      await page.locator('[data-psb="editor-preview-toggle"]').click();
      await expect(
        page
          .frameLocator('iframe.psb-preview-frame')
          .getByRole('heading', { name: '我的摄影档案', level: 1 }),
      ).toBeVisible();
      await app.close();
      app = await openApp(userData, site);
      const reopened = await app.firstWindow({ timeout: 120_000 });
      await expect(reopened).toHaveTitle('Light Studio · 光影工坊', { timeout: 120_000 });
      await navigation(reopened, '页面').click();
      await reopened.locator('[data-psb="editor-right-tab-page"]').click();
      await expect(reopened.locator('#page-editor-title')).toHaveValue('我的摄影档案');
      await reopened.locator('[data-psb="editor-back"]').click();
      const zipped = await exportSite(reopened, root, portfolio);
      expect(browserName).toBe('chromium');
      const browser = await chromium.launch();
      try {
        for (const width of [1280, 390]) {
          const context = await browser.newContext({
            offline: true,
            viewport: { width, height: 900 },
          });
          const offline = await context.newPage();
          const home = pathToFileURL(join(zipped, 'index.html')).href;
          await offline.goto(home);
          await expect(
            offline.getByRole('heading', { name: '我的摄影档案', level: 1 }),
          ).toBeVisible();
          await offline.screenshot({ path: info.outputPath(`home-${width}.png`) });
          if (portfolio) {
            await expect(offline.getByText('把城市和远方留下', { exact: true })).toBeVisible();
            await expect(offline.locator('main [data-block-instance]')).toHaveCount(4);
            await expect
              .poll(() =>
                offline
                  .locator('main img')
                  .evaluateAll(
                    (images: HTMLImageElement[]) =>
                      images.length > 0 && images.every((image) => image.naturalWidth > 0),
                  ),
              )
              .toBe(true);
            const entry = offline.locator('main').getByRole('link', { name: /街头纪实/u });
            await entry.click();
            await expect(
              offline.getByRole('heading', { name: '城市漫游', level: 1 }),
            ).toBeVisible();
            await expect(offline.locator('main figure', { hasText: 'Photo2' })).toBeVisible();
            await expect(offline.locator('main figure', { hasText: '未命名组照' })).toHaveCount(0);
            await offline.screenshot({ path: info.outputPath(`street-${width}.png`) });
            const streetWorkImg = offline
              .locator('main figure', { hasText: 'Photo1' })
              .locator('img');
            const streetWorkHref = await streetWorkImg.getAttribute('data-psb-lb-href');
            expect(streetWorkHref).toBeTruthy();
            const address = new URL(streetWorkHref!, offline.url()).href;
            await offline.goto(address);
            await expect(offline.locator('main img')).toHaveCount(1);
            await expect
              .poll(() =>
                offline
                  .locator('main img')
                  .first()
                  .evaluate((img: HTMLImageElement) => img.naturalWidth),
              )
              .toBeGreaterThan(0);
            await offline.locator('header nav').getByRole('link', { name: '建筑与光' }).click();
            await expect(
              offline.getByRole('heading', { name: '建筑与光', level: 1 }),
            ).toBeVisible();
            const archPhoto1Href = await offline
              .locator('main figure', { hasText: 'Photo1' })
              .locator('img')
              .getAttribute('data-psb-lb-href');
            expect(archPhoto1Href).toBeTruthy();
            expect(new URL(archPhoto1Href!, offline.url()).href).toBe(address);
            const seriesHref = await offline
              .locator('main figure', { hasText: '未命名组照' })
              .locator('img')
              .getAttribute('data-psb-lb-href');
            expect(seriesHref).toBeTruthy();
            await offline.goto(new URL(seriesHref!, offline.url()).href);
            await expect(offline.locator('main img')).toHaveCount(2);
            await expect
              .poll(() =>
                offline
                  .locator('main img')
                  .evaluateAll((images: HTMLImageElement[]) =>
                    images.every((image) => image.naturalWidth > 0),
                  ),
              )
              .toBe(true);
            await offline.screenshot({ path: info.outputPath(`detail-${width}.png`) });
          }
          await expect
            .poll(() => offline.evaluate(() => document.documentElement.scrollWidth))
            .toBe(width);
          await context.close();
        }
      } finally {
        await browser.close();
      }
    } finally {
      await app.close();
    }
  });
}
