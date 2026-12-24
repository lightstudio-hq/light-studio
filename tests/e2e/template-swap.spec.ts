/**
 * 换模板 → 构建 → 产物断言（B2 S5；任务书 §3 S5 的 e2e 新增条）。
 *
 * 与 `studio-smoke.spec.ts` 分工：那边断 Studio 界面，这边断**换版之后的构建产物**：
 * full-frame → editorial-black → full-frame（换回）共三次构建，产物包含五版式页面
 * （home / gallery / about / custom / detail-preset）且关键 `data-slot` 钩子在，并补
 * 迁址样本（DP008，两阶段地址触发 moved-alias）与撤下样本（DP004）：
 * ① 同一份夹具换到 editorial-black 再换回，页面清单、manifest 页面表、地址、
 *   导航链接与输入计数逐项一致，alias / 撤下页产物与模板无关（跨预设逐字节相等）；
 * ② 换回 full-frame 的产物与首版逐字节一致（除迁址样本按设计变化），preset /
 *   presetDigest 符合预期。
 *
 * 夹具由 `prepare-swap-site.mjs` 在 beforeAll 里准备（不挂 webServer 命令链：
 * 本夹具不与 Studio 服务共享目录，也不抢 `.studio/session.json`）。换版动作
 * 按产品语义只写 `site.preset` 一个字段（`apps/studio/src/server/template.ts`
 * 头注三条边界之 2），构建走 `prepare-site.entry.ts` 的 `runBuild`（Studio
 * 构建同款函数）。断言全部读盘上的产物 HTML，不起浏览器页面。
 *
 * 模板样式的锚点：两套模板 CSS 的令牌消费互斥——full-frame 只消费 `--media`，
 * editorial-black 只消费 `--gold`，head 里的 `<style>` 内联了模板全文，用它能
 * 钉住「产物用的是哪套模板」。
 *
 * 时长（testing.md §10 预算口径）：beforeAll 三次构建（单 Vite 会话内三次
 * buildSite）加纯读文件断言；E2E-02 单条预算 120s、冒烟三条 ≤300s（testing.md §3 / §10.1）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

const SWAP_DIR = join(process.cwd(), 'tests', '.tmp', 'e2e-swap');
const FF_DIR = join(SWAP_DIR, 'dist-fullframe', 'zh-CN');
const EB_DIR = join(SWAP_DIR, 'dist-editorial', 'zh-CN');
const EB_EN_DIR = join(SWAP_DIR, 'dist-editorial', 'en');
const FF2_DIR = join(SWAP_DIR, 'dist-fullframe-again', 'zh-CN');
const FF2_EN_DIR = join(SWAP_DIR, 'dist-fullframe-again', 'en');

/** 五版式 × 两模板的关键 data-slot 钩子（实测自两套产物的真实输出）。 */
const FIVE_LAYOUT_PAGES = [
  {
    layout: 'home',
    file: 'index.html',
    slots: ['site.header', 'page.hero', 'page.body', 'page.footer'],
  },
  {
    layout: 'gallery',
    file: 'portfolio/index.html',
    slots: ['site.header', 'page.body', 'page.aside', 'page.footer'],
  },
  {
    layout: 'about',
    file: 'studio/index.html',
    slots: ['site.header', 'page.body', 'page.footer'],
  },
  {
    layout: 'custom',
    file: 'notes/index.html',
    slots: ['site.header', 'page.body', 'page.footer'],
  },
  {
    // detail-preset 版式：detail.meta 只在 editorial-black 的 layouts 里声明
    // （full-frame 夹具级模板不挂它）；detail.gallery 因数据面缺口 G-1 两边都不输出。
    layout: 'detail-preset',
    file: 'series-ridge/index.html',
    slots: ['site.header', 'page.footer'],
    editorialOnlySlots: ['detail.meta'],
  },
] as const;

const readPage = (dir: string, file: string): string => {
  const path = join(dir, file);
  expect(existsSync(path), `产物存在：${path}`).toBe(true);
  return readFileSync(path, 'utf8');
};

/** 剥掉内联模板 CSS 再做类名计数（<style> 里的选择器会污染全文计数）。 */
const stripStyles = (html: string): string => html.replace(/<style[\s\S]*?<\/style>/gi, ' ');

/** site-manifest.json 里本 spec 用到的最小结构（字段定义见 build-output.md §3）。 */
interface ManifestPage {
  readonly id: string;
  readonly kind: string;
  readonly address: string;
  readonly path: string;
  readonly indexable: boolean;
}

interface SwapManifest {
  readonly preset: string;
  readonly presetDigest: string;
  readonly locale: string;
  readonly pages: readonly ManifestPage[];
  readonly inputCounts: Record<string, number>;
  readonly sourceFingerprints: Record<string, string>;
}

const readManifest = (dir: string): SwapManifest =>
  JSON.parse(readFileSync(join(dir, 'site-manifest.json'), 'utf8')) as SwapManifest;

/** 递归列出目录下的 html 文件（正斜杠相对路径，升序），用于产物清单比对。 */
const walkHtml = (dir: string, prefix = ''): string[] =>
  readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? walkHtml(dir, `${prefix}${entry.name}/`)
        : entry.name.endsWith('.html')
          ? [`${prefix}${entry.name}`]
          : [],
    )
    .sort();

/** manifest 页面表的身份键（id + 产物种类 + 地址 + 路径 + 可索引位）。 */
const pageKey = (page: ManifestPage): string =>
  `${page.id}|${page.kind}|${page.address}|${page.path}|${String(page.indexable)}`;

const pageKeys = (manifest: SwapManifest): string[] => manifest.pages.map(pageKey).sort();

test.beforeAll(() => {
  execFileSync('node', ['tests/e2e/prepare-swap-site.mjs'], {
    cwd: process.cwd(),
    stdio: 'inherit',
    timeout: 600_000,
  });
});

test('full-frame 产物：五版式页面齐全、钩子在、head 是 full-frame 样式', () => {
  for (const target of FIVE_LAYOUT_PAGES) {
    const html = readPage(FF_DIR, target.file);
    for (const slot of target.slots) {
      expect(html, `${target.layout} 版式含 data-slot="${slot}"`).toContain(`data-slot="${slot}"`);
    }
    expect(html, 'head 内联样式消费 --media（full-frame 独有）').toContain('var(--media)');
    expect(html, '不含 --gold（那是 editorial-black 的令牌）').not.toContain('var(--gold)');
  }
});

test('换到 editorial-black 重建：五版式页面齐全、detail.meta 上产物、空态唯一占位', () => {
  for (const target of FIVE_LAYOUT_PAGES) {
    const html = readPage(EB_DIR, target.file);
    for (const slot of [
      ...target.slots,
      ...('editorialOnlySlots' in target ? target.editorialOnlySlots : []),
    ]) {
      expect(html, `${target.layout} 版式含 data-slot="${slot}"`).toContain(`data-slot="${slot}"`);
    }
    expect(html, 'head 内联样式消费 --gold（editorial-black 独有）').toContain('var(--gold)');
    expect(html, '不含 --media（那是 full-frame 的令牌）').not.toContain('var(--media)');
  }

  // 换版不丢参数：series-ridge 的两条 customFields 参数行随 detail.meta 一起上产物。
  const detail = stripStyles(readPage(EB_DIR, 'series-ridge/index.html'));
  const metaBlock = /<div[^>]*data-slot="detail\.meta"[\s\S]*?<\/div>/.exec(detail)?.[0] ?? '';
  expect(
    metaBlock.match(/class="[^"]*tpl-caption[^"]*"/g) ?? [],
    'detail.meta 参数行恰 2 条',
  ).toHaveLength(2);

  // 空态唯一占位（list.empty 语义）：gallery 空态页零 .tpl-item；gallery 版式挂
  // aside 且无目录模块 → body 与 aside 各 1 个 .tpl-empty，全文恰 2。
  const emptyGallery = stripStyles(readPage(EB_DIR, 'gallery-empty/index.html'));
  expect((emptyGallery.match(/class="[^"]*tpl-item[^"]*"/g) ?? []).length, '零假卡片').toBe(0);
  expect(
    (emptyGallery.match(/class="[^"]*tpl-empty[^"]*"/g) ?? []).length,
    '空态占位恰 2（body+aside）',
  ).toBe(2);
});

test('换到 editorial-black 再换回 full-frame：页面、地址、导航与输入计数一致', () => {
  const eb = readManifest(EB_DIR);
  const ebEn = readManifest(EB_EN_DIR);
  const ff2 = readManifest(FF2_DIR);
  const ff2En = readManifest(FF2_EN_DIR);

  // 换版不丢页面：两版产物（同输入版本）html 清单逐项相等，zh 与 en 各一份。
  expect(walkHtml(EB_DIR), 'zh 产物清单一致').toEqual(walkHtml(FF2_DIR));
  expect(walkHtml(EB_EN_DIR), 'en 产物清单一致').toEqual(walkHtml(FF2_EN_DIR));

  // manifest 页面表一致：id / kind / address / path / indexable 全等（含 alias 行）。
  expect(pageKeys(eb), 'zh manifest 页面表一致').toEqual(pageKeys(ff2));
  expect(pageKeys(ebEn), 'en manifest 页面表一致').toEqual(pageKeys(ff2En));
  expect(eb.locale).toBe('zh-CN');
  expect(ebEn.locale).toBe('en');

  // 作品 / 组照 / 合集 / 页面的输入计数不因换版丢失。
  expect(eb.inputCounts).toEqual(ff2.inputCounts);

  // preset 与 presetDigest 符合预期：换了模板 → 两者都变；内容指纹不变。
  expect(eb.preset).toBe('editorial-black');
  expect(ff2.preset).toBe('full-frame');
  expect(eb.presetDigest, '换模板必变 presetDigest（build-output.md §3）').not.toBe(
    ff2.presetDigest,
  );
  expect(eb.sourceFingerprints.content).toEqual(ff2.sourceFingerprints.content);
  expect(eb.sourceFingerprints.templates).not.toEqual(ff2.sourceFingerprints.templates);

  // 导航与站内链接一致：首页全部 href（导航 + 模块链接）逐项相等，且全相对
  // （无前导斜杠 → 产物可独立打开；basePath 语义同源 resolveHref）。
  for (const [ebHome, ff2Home] of [
    [EB_DIR, FF2_DIR],
    [EB_EN_DIR, FF2_EN_DIR],
  ] as const) {
    const hrefs = (dir: string): string[] =>
      [...stripStyles(readPage(dir, 'index.html')).matchAll(/href="([^"]+)"/g)]
        .flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
        .sort();
    expect(hrefs(ebHome), '首页链接与换回后一致').toEqual(hrefs(ff2Home));
  }

  // 走模板的页面产物随模板变（这正是换版的意义），但与模板无关的状态页
  // （renderOne 分流，aliases.ts）跨预设逐字节相等。
  for (const file of ['old-address/index.html', 'detail/index.html']) {
    expect(readFileSync(join(EB_DIR, file), 'utf8'), `${file} 与模板无关（跨预设相等）`).toBe(
      readFileSync(join(FF2_DIR, file), 'utf8'),
    );
  }

  // 静态产物可独立打开：全部产物（zh + en）零绝对路径引用。
  for (const dir of [EB_DIR, EB_EN_DIR]) {
    for (const file of walkHtml(dir)) {
      const html = readFileSync(join(dir, file), 'utf8');
      expect(html, `${file} 无绝对路径引用`).not.toMatch(/(?:href|src)="\//);
    }
  }
});

test('换回 full-frame：内容与地址和首版一致（仅迁址样本按设计变化）', () => {
  const ff = readManifest(FF_DIR);
  const ff2 = readManifest(FF2_DIR);

  // manifest：同一模板 → preset / presetDigest 复原；页面表恰差迁址样本三行。
  expect(ff2.preset).toBe(ff.preset);
  expect(ff2.presetDigest).toBe(ff.presetDigest);
  const keys1 = pageKeys(ff);
  const keys2 = pageKeys(ff2);
  const ffOnly = keys1.filter((key) => !keys2.includes(key));
  const ff2Only = keys2.filter((key) => !keys1.includes(key));
  expect(ffOnly, '首版独有：旧地址上的正页').toEqual([
    '01JD8Q2W3X4Y5Z6A7B8C9DP008|page|old-address|old-address/index.html|true',
  ]);
  expect(ff2Only, '换回版独有：新地址正页 + 旧地址别名（indexable=false）').toEqual([
    '01JD8Q2W3X4Y5Z6A7B8C9DP008|moved-alias|old-address|old-address/index.html|false',
    '01JD8Q2W3X4Y5Z6A7B8C9DP008|page|new-address|new-address/index.html|true',
  ]);
  expect(ff2.inputCounts).toEqual(ff.inputCounts);

  // 产物字节：除迁址样本的两处落点外，首版与换回版逐字节一致（地址、内容零漂移）。
  const ffFiles = walkHtml(FF_DIR);
  expect(walkHtml(FF2_DIR).filter((file) => !ffFiles.includes(file))).toEqual([
    'new-address/index.html',
  ]);
  for (const file of ffFiles) {
    if (file === 'old-address/index.html') {
      continue; // 首版是正页、换回版是别名，字节必然不同——内容归属已在 manifest 断言。
    }
    expect(readFileSync(join(FF_DIR, file), 'utf8'), `${file} 换回后逐字节一致`).toBe(
      readFileSync(join(FF2_DIR, file), 'utf8'),
    );
  }
});

test('editorial-black 产物中的旧地址页、撤下页与空态', () => {
  // 旧地址页：不走模板（零 <style>、零 data-slot）、noindex 终端页，
  // 带指向新地址的相对链接（禁 meta refresh / 脚本跳转，build-output.md §9）。
  const alias = readPage(EB_DIR, 'old-address/index.html');
  expect(alias, '零模板样式').not.toContain('<style');
  expect(alias, '零模板钩子').not.toContain('data-slot=');
  expect(alias, 'noindex').toContain('content="noindex"');
  expect(alias, '指向新地址的相对链接').toContain('href="../new-address/index.html"');
  expect(alias, '禁自动跳转').not.toContain('http-equiv');

  // 撤下页：同走 renderWithdrawn，零模板痕迹、noindex、无去向链接。
  const withdrawn = readPage(EB_DIR, 'detail/index.html');
  expect(withdrawn, '零模板样式').not.toContain('<style');
  expect(withdrawn, '零模板钩子').not.toContain('data-slot=');
  expect(withdrawn, 'noindex').toContain('content="noindex"');
  expect(withdrawn, '无去向链接').not.toContain('tpl-link');

  // 空态：modules: [] 的正文页恰 1 个 .tpl-empty 占位、0 张假卡；跟空合集的
  // gallery 空态页正文与 aside 各 1 个占位（aside 挂版式但无目录模块）。
  const emptyPage = stripStyles(readPage(EB_DIR, 'empty/index.html'));
  expect((emptyPage.match(/class="[^"]*tpl-item[^"]*"/g) ?? []).length, '零假卡片').toBe(0);
  expect((emptyPage.match(/class="[^"]*tpl-empty[^"]*"/g) ?? []).length, '空态占位恰 1').toBe(1);
});
