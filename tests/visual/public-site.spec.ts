/**
 * 公开站视觉基线（B2 S0 起；ADR-0101 / D-302 退役 7 套旧预设后仅保留 editorial-black）。
 *
 * 数据面：`prepare-site.mjs --preset editorial-black` 把 `tests/fixtures/typical` 副本按
 * `tests/fixtures/legacy-test-templates/editorial-black` 构建成
 * `tests/.tmp/visual-site-editorial-black/dist/<locale>/`，`serve-site.mjs` 静态伺服
 * （清单见 `site-presets.ts`）。公开站无登录态，不需要令牌注入；等待与禁动画参数沿用
 * `helpers.expectScreenshot`（字体/图片 decode + 全局 `animations: 'disabled'`）。
 *
 * 基线命名与覆盖矩阵：editorial-black 沿用 S0 起的历史前缀 `site`，共 13 张基线 + 1 条
 * 目录计数 DOM 断言（合计 14 条用例）：
 * - 桌面 5 页（1366×900）：home（首页）、gallery（展列页）、detail（组照详情，夹具里
 *   `series-ridge` 带 customFields，能看到 `detail.meta` 参数区）、about（关于页）、
 *   custom（prepare 补的叙事页）。
 * - 手机 4 页（390×844，含不横向滚动断言）：home、about、gallery、detail。
 * - 附加态 4 张（1366×900）：empty 空态页（`page.body` 只有 `list.empty` 占位、无假卡片）、
 *   `site-detail-meta-off`（河岸速写无 customFields，参数行零条且不输出空容器）、
 *   `site-withdrawn`（prepare 副本里撤下的 DP004，不走模板、无任何 `data-slot` 钩子）、
 *   `site-gallery-empty`（gallery 版式空态，aside 收纳不可见）。
 * - 目录计数断言：副本首页目录追加了一条跟合集的入口，count 非 null 显示、
 *   showCount=true 但 count=null 的条目运行时不输出计数位（`resolveCatalogCount`，D-078）。
 */
import { expectScreenshot } from './helpers.js';
import { expect, test } from './site-presets.js';

interface SitePageTarget {
  readonly page: string;
  readonly path: string;
  readonly slot: string;
}

/** 桌面档基线表（1366×900），按预设 id 配置。 */
const DESKTOP_PAGES: Readonly<Record<string, readonly SitePageTarget[]>> = {
  'editorial-black': [
    { page: 'home', path: '/zh-CN/', slot: 'page.hero' },
    { page: 'gallery', path: '/zh-CN/portfolio/', slot: 'page.body' },
    // G-1（wave3 S4-a）已销项：compose 给详情页注入作品自带投影，
    // `detail.gallery` 渲染全组图；断言钩子仍用 `detail.meta`（series-ridge 带 customFields）。
    { page: 'detail', path: '/zh-CN/series-ridge/', slot: 'detail.meta' },
    { page: 'about', path: '/zh-CN/studio/', slot: 'page.body' },
    { page: 'custom', path: '/zh-CN/notes/', slot: 'page.body' },
  ],
};

/** 手机档基线表（390×844，含不横向滚动断言），按预设 id 配置。 */
const MOBILE_PAGES: Readonly<Record<string, readonly SitePageTarget[]>> = {
  'editorial-black': [
    { page: 'home', path: '/zh-CN/', slot: 'page.hero' },
    { page: 'about', path: '/zh-CN/studio/', slot: 'page.body' },
    { page: 'gallery', path: '/zh-CN/portfolio/', slot: 'page.body' },
    { page: 'detail', path: '/zh-CN/series-ridge/', slot: 'detail.meta' },
  ],
};

/**
 * 基线前缀：editorial-black 沿用 S0 起的历史名 `site`（零重录），其余 `site-<id>`。
 */
const LEGACY_PREFIXES: Readonly<Record<string, string>> = { 'editorial-black': 'site' };

const baselinePrefix = (id: string): string => LEGACY_PREFIXES[id] ?? `site-${id}`;

/**
 * 取本预设的页面表；未配置的预设（含夹具漏配的空 id）在此给出明确报错，
 * 而不是误连别家端口或静默零基线。
 */
const presetPages = (
  table: Readonly<Record<string, readonly SitePageTarget[]>>,
  id: string,
): readonly SitePageTarget[] => {
  const pages = table[id];
  if (pages === undefined) {
    throw new Error(
      `公开站基线未配置预设「${id}」：请在 DESKTOP_PAGES / MOBILE_PAGES 补页面表` +
        `（预设清单见 tests/visual/site-presets.ts）`,
    );
  }
  return pages;
};

/** 用例注册面：所有预设的页面并集（同一用例在各 site 项目里各跑各的表）。 */
const DESKTOP_UNION = [
  ...new Map(
    Object.values(DESKTOP_PAGES)
      .flat()
      .map((t) => [t.page, t]),
  ).values(),
];
const MOBILE_UNION = [
  ...new Map(
    Object.values(MOBILE_PAGES)
      .flat()
      .map((t) => [t.page, t]),
  ).values(),
];

const siteOrigin = (port: number): string => `http://127.0.0.1:${String(port)}`;

for (const target of DESKTOP_UNION) {
  test(`公开站基线：${target.page}-1366x900`, async ({ page, sitePreset }) => {
    const pages = presetPages(DESKTOP_PAGES, sitePreset.id);
    const entry = pages.find((item) => item.page === target.page);
    test.skip(entry === undefined, `预设 ${sitePreset.id} 不为 ${target.page} 出桌面基线`);
    if (entry === undefined) {
      return;
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${siteOrigin(sitePreset.port)}${entry.path}`);
    // 到的是渲染完成的产物页：站头与目标版式的钩子都在 DOM 里。
    await expect(page.locator('[data-slot="site.header"]')).toBeVisible();
    await expect(page.locator(`[data-slot="${entry.slot}"]`).first()).toBeVisible();
    await expectScreenshot(page, `${baselinePrefix(sitePreset.id)}-${entry.page}-1366x900.png`);
  });
}

for (const target of MOBILE_UNION) {
  test(`公开站基线：${target.page}-390x844`, async ({ page, sitePreset }) => {
    const pages = presetPages(MOBILE_PAGES, sitePreset.id);
    const entry = pages.find((item) => item.page === target.page);
    test.skip(entry === undefined, `预设 ${sitePreset.id} 不为 ${target.page} 出手机基线`);
    if (entry === undefined) {
      return;
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${siteOrigin(sitePreset.port)}${entry.path}`);
    await expect(page.locator('[data-slot="site.header"]')).toBeVisible();
    await expect(page.locator(`[data-slot="${entry.slot}"]`).first()).toBeVisible();
    // S1 验收口径：390 宽不横向滚动（文档元素不超视口宽）。
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(390);
    await expectScreenshot(page, `${baselinePrefix(sitePreset.id)}-${entry.page}-390x844.png`);
  });
}

/** 附加态基线只归 editorial-black：运行时行为断言与预设无关，不按预设复制同像素基线。 */
const skipUnlessBlack = (sitePreset: { readonly id: string }): void => {
  test.skip(
    sitePreset.id !== 'editorial-black',
    `附加态基线暂只由 editorial-black 出图（当前预设 ${sitePreset.id}）`,
  );
};

/**
 * B2 S2 空态基线：`page.body` 里只有 `list.empty` 占位这一种东西——
 * 一条 `.tpl-empty`，零个 `.tpl-item`（不凑假卡片，template-contract §6.1）。
 */
test('公开站基线：site-empty-1366x900.png（空态唯一占位）', async ({ page, sitePreset }) => {
  skipUnlessBlack(sitePreset);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${siteOrigin(sitePreset.port)}/zh-CN/empty/`);
  await expect(page.locator('[data-slot="site.header"]')).toBeVisible();
  const body = page.locator('[data-slot="page.body"]');
  await expect(body).toBeVisible();
  await expect(body.locator('.tpl-empty')).toHaveCount(1);
  await expect(body.locator('.tpl-item')).toHaveCount(0);
  await expectScreenshot(page, 'site-empty-1366x900.png');
});

/**
 * B2 S2 目录计数位：副本首页目录四条里只有「河岸展列」（目标页跟合集）有计数；
 * 「关于页」showCount=true 但 count=null → 运行时不输出计数位，页面上的
 * `.tpl-count` 恰好 1 个（既证明非 null 会显示，也证明 null 不留空位）。
 * 这是运行时行为、与预设无关：每套预设项目里都跑一遍，作为跨预设一致性证据。
 */
test('公开站目录计数：count 非 null 显示、null 不留空位', async ({ page, sitePreset }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${siteOrigin(sitePreset.port)}/zh-CN/`);
  const counts = page.locator('[data-slot="page.body"] .tpl-count');
  await expect(counts).toHaveCount(1);
  await expect(counts).toHaveText('2');
});

/**
 * B2 S4 参数关闭态基线（wave3 S4-a 起语义更新）：河岸速写（夹具里唯一
 * `customFields: []` 且不在撤下样本路径上的单图作品）的详情页——G-8 后
 * `detail.meta` 常驻标题块（h1=作品名），参数行零条（I-12 的「不输出」落在
 * 参数行，不再落在整个容器），页面上的 `.tpl-caption` 只剩页脚作者一行。
 * 这是任务书 S4 要求的「关闭态证据」：参数区缺席时不留空参数行，模板 CSS
 * 也不留残留样式（规则全挂在 [data-slot='detail.meta']）。
 */
test('公开站基线：site-detail-meta-off-1366x900.png（参数区不输出空容器）', async ({
  page,
  sitePreset,
}) => {
  skipUnlessBlack(sitePreset);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${siteOrigin(sitePreset.port)}/zh-CN/single-river/`);
  await expect(page.locator('[data-slot="site.header"]')).toBeVisible();
  const meta = page.locator('[data-slot="detail.meta"]');
  await expect(meta).toHaveCount(1);
  await expect(meta.locator('h1.tpl-title')).toHaveText('河岸速写');
  await expect(meta.locator('.tpl-caption')).toHaveCount(0);
  await expect(page.locator('[data-slot="page.footer"]')).toBeVisible();
  await expect(page.locator('.tpl-caption')).toHaveCount(1);
  await expectScreenshot(page, 'site-detail-meta-off-1366x900.png');
});

/**
 * B2 S4 撤下页基线：prepare 副本里 `withdrawn: true` 的 DP004（地址 `detail`）。
 * 撤下页由 `renderWithdrawn` 渲染（aliases.ts）：完整 HTML 但**不注入模板 CSS**、
 * 无任何 `data-slot` 钩子（build-shared.ts renderOne 按种类分流，契约
 * build-output.md §9 + ADR-0017）——`toHaveCount(0)` 钉住「不走模板」这一事实，
 * 基线图钉住「纯文字 + 浏览器默认样式」的现状（竞品手记缺口 G-2，模板改不动，
 * 已登记交主会话）。内容断言只到标题/说明可见，不锁文案全文（文案归 i18n）。
 */
test('公开站基线：site-withdrawn-1366x900.png（撤下说明页）', async ({ page, sitePreset }) => {
  skipUnlessBlack(sitePreset);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${siteOrigin(sitePreset.port)}/zh-CN/detail/`);
  await expect(page.locator('h1.tpl-title')).toBeVisible();
  await expect(page.locator('p.tpl-lede')).toBeVisible();
  await expect(page.locator('[data-slot]')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveCount(1);
  await expectScreenshot(page, 'site-withdrawn-1366x900.png');
});

/**
 * B2 S3 gallery 版式空态基线：`kind: gallery` 的页面跟一个空合集（prepare 副本里
 * `workIds: []` 的 DC003）——`page.body` 里是「模块标题 + list.empty 占位」，
 * 零个 `.tpl-item`（不凑假卡片）。同页没有目录模块 → `page.aside` 只剩占位，
 * S3 降级规则把它整条收纳：元素仍在 DOM（`toHaveCount(1)` 只断言挂载），
 * 但不可见（display:none），正文上方不再出现「暂无内容」带。
 */
test('公开站基线：site-gallery-empty-1366x900.png（gallery 版式空态）', async ({
  page,
  sitePreset,
}) => {
  skipUnlessBlack(sitePreset);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${siteOrigin(sitePreset.port)}/zh-CN/gallery-empty/`);
  await expect(page.locator('[data-slot="site.header"]')).toBeVisible();
  const body = page.locator('[data-slot="page.body"]');
  await expect(body).toBeVisible();
  await expect(body.locator('.tpl-empty')).toHaveCount(1);
  await expect(body.locator('.tpl-item')).toHaveCount(0);
  const aside = page.locator('[data-slot="page.aside"]');
  await expect(aside).toHaveCount(1);
  await expect(aside).not.toBeVisible();
  await expectScreenshot(page, 'site-gallery-empty-1366x900.png');
});
