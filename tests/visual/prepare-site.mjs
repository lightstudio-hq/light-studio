/**
 * 公开站视觉夹具准备（B2 S0）。
 *
 * 由 `tests/configs/playwright.visual.config.ts` 的 `webServer` 命令链调用
 * （`node prepare-site.mjs && node serve-site.mjs`），不放在配置顶层：
 * Playwright 会再次求值配置模块，顶层删除会和正在运行的服务抢文件。
 *
 * 与早期 Studio 夹具的三点差异：
 * 1. `site.preset` 改为内置 `editorial-black`：夹具自带 `templates/user-xx` 覆盖模板，
 *    原样构建截到的是 user-xx 而不是 B2 要重建的预设。只改 `tests/.tmp/visual-site`
 *    这份副本，夹具原文不动（`fixtures:verify` 读的是原文，不受影响）。
 * 2. 补一个 `kind: custom` 的叙事页：夹具四个页面只覆盖 home / gallery / about /
 *    detail-preset 四种版式，五种版式基线缺 custom。页 id 沿用夹具的编号段
 *    （Crockford base32，过 `zId`），中英双地址、双语 intro——不给夹具添预期外告警。
 *    B2 S2 起另补：一个 `modules: []` 的空态页（地址 `empty`，`list.empty` 唯一
 *    占位的基线），与首页目录追加一条「跟合集」入口（count 非 null，做计数位
 *    显示 / null 不留空位的同屏证据）——同样只改副本，夹具原文不动。
 *    B2 S4 起再补：把 `kind: detail-preset` 的结构占位页（DP004，地址 `detail`）
 *    撤下——它的产物落 `kind: 'withdrawn'` 说明页（build-output.md §9、
 *    compose-site.ts 的 `page.withdrawn` 分支），是撤下页基线
 *    `site-withdrawn-1366x900.png` 的样本。选它而不撤某件作品：该页不进导航、
 *    不被任何目录条目或模块引用，撤下不改变其余页面的产物（作品撤下会从
 *    about/首页的作品列表里消失，动到既有 about/home 基线）。
 *    cimaise 迁移 M4 再补：迁址样本页（DP008，零模块 custom 页）做**两遍正式构建**
 *    ——第一遍落 `old-address`，改地址后第二遍经上一版 manifest 真实触发
 *    `moved-alias` 旧地址页（D-069；不走模板，build-output.md §9）。
 * 3. 派生图 + 正式构建在同一个命令链里完成（见 `prepare-site.entry.ts`）：
 *    派生图走导入链同款 `renderVariants`，构建直接调 `runBuild`（Studio 构建复用的
 *    就是它，`apps/studio/src/server/state.ts`），产出 `dist/<locale>/` 后由
 *    `serve-site.mjs` 静态伺服给 Playwright 截图。
 *
 * B2 T1 起按预设参数化：`--preset <id>`（缺省 editorial-black）决定
 * `site.preset` 与副本目录（`tests/.tmp/visual-site-<preset>/`），每预设一套
 * dist 与静态服务，互不覆盖。预设清单的单一真相在 `tests/visual/site-presets.ts`。
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argValue = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PRESET = argValue('--preset') ?? 'editorial-black';
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', `visual-site-${PRESET}`);
const FIXTURE_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'typical');

// vite 只在 apps/studio 的依赖里声明（pnpm 不提升到仓库根），从这里解析它的 ESM 入口。
const resolveFromStudio = createRequire(join(REPO_ROOT, 'apps', 'studio', 'package.json'));
const { createServer } = await import(pathToFileURL(resolveFromStudio.resolve('vite')).href);

/** 补充的 custom 版式页面：id 沿夹具编号段，地址 `notes`。 */
const CUSTOM_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP005';
const CUSTOM_PAGE_ADDRESS = 'notes';
const CUSTOM_PAGE_MD = `---
id: ${CUSTOM_PAGE_ID}
kind: custom
parentId: null
title: 手记
intro:
  zh-CN: 自定义版式的叙事页，验证长图文阅读排版。
  en: A narrative page exercising the custom layout.
modules:
  - type: section
    title: 夜航
    intro:
      zh-CN: 单图作品的一次夜间记录。
      en: A night study built from a single work.
    source:
      mode: fixed
      workIds:
        - 01JD8Q2W3X4Y5Z6A7B8C9DW004
inNavigation: false
order: 4
withdrawn: false
---

自定义版式正文。
`;

/**
 * B2 S2：空态页（`modules: []` → `page.body` 只剩 `list.empty` 占位），地址 `empty`。
 * 任务书 §3 S2 的空态基线用「临时清空内容的副本项目」方式取得：只改 `tests/.tmp`
 * 副本，夹具原文不动（`fixtures:verify` 读的是原文，不受影响）。
 */
const EMPTY_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP006';
const EMPTY_PAGE_ADDRESS = 'empty';
const EMPTY_PAGE_MD = `---
id: ${EMPTY_PAGE_ID}
kind: custom
parentId: null
title: 空态
intro:
  zh-CN: 空态基线页：正文没有配置任何模块。
  en: An empty-state baseline page without any module.
modules: []
inNavigation: false
order: 5
withdrawn: false
---

空态正文。
`;

/**
 * B2 S3：gallery 版式的空态页（地址 `gallery-empty`）——`kind: gallery` + 一个
 * follow 空合集（`workIds: []`，schema 只约束 `z.array(zId)` 不设下限）的展列模块：
 * 运行时给出「模块标题 + list.empty 占位」（`page.ts` renderModule 的
 * `worksList ?? emptyMessage` 分支），正是任务书 S3 的「list.empty 在 gallery 版式
 * 的空态」。同页没有目录模块 → page.aside 只剩占位，S3 降级规则把它整条收纳，
 * 截图同时钉住两种表现。只改副本，夹具原文不动。
 */
const GALLERY_EMPTY_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP007';
const GALLERY_EMPTY_ADDRESS = 'gallery-empty';
const GALLERY_EMPTY_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC003';
const GALLERY_EMPTY_PAGE_MD = `---
id: ${GALLERY_EMPTY_PAGE_ID}
kind: gallery
parentId: null
title: 空展列
intro:
  zh-CN: gallery 版式空态：展列模块跟着一个空合集。
  en: A gallery layout empty state following an empty collection.
modules:
  - type: gallery
    title: 空合集
    source:
      mode: follow
      collectionId: ${GALLERY_EMPTY_COLLECTION_ID}
      includeDescendants: false
inNavigation: false
order: 6
withdrawn: false
---

空展列正文。
`;

/**
 * cimaise 迁移 M4：旧地址页样本（地址两阶段变更 `old-address` → `new-address`）。
 * `moved-alias` 产物的真实触发路径是「上一版 manifest + 本轮同 id 地址变化」
 * （compose-site.ts 的 `input.prevManifest` 分支，D-069；首次构建没有上一版就不生成），
 * 因此 prepare 跑**两遍正式构建**：第一遍落在 `old-address`，随后改写地址再构建，
 * 第二遍从 `dist/<locale>/site-manifest.json` 读到上一版，在旧地址落 moved-alias
 * （带去向链接、不走模板——build-shared.ts renderOne 分流，契约 build-output.md §9）。
 * 选零模块 custom 页且不进导航、不被引用：旧地址变化不影响任何既有基线页面。
 * 只改副本，夹具原文不动。
 */
const MOVED_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP008';
const MOVED_PAGE_OLD_ADDRESS = 'old-address';
const MOVED_PAGE_NEW_ADDRESS = 'new-address';
const movedPageMd = (address) => `---
id: ${MOVED_PAGE_ID}
kind: custom
parentId: null
title: 迁址样本
intro:
  zh-CN: 旧地址页样本：构建间变更地址，旧地址落 moved-alias 说明页。
  en: A moved-alias sample rebuilt at a new address between builds.
modules: []
inNavigation: false
order: 7
withdrawn: false
---

迁址样本正文（地址 ${address}）。
`;

/**
 * B2 S2：给副本首页目录追加一条「跟合集」的入口（目标 = 展列页，其 gallery 模块
 * follow 河岸子集 → compose 按该合集作品数给 count=2，D-078）。夹具原有三条目录里
 * 「关于页」showCount=true 但目标是普通页（count=null），运行时不输出计数位——
 * 两者同屏，正好做「count 非 null 显示 / null 不留空位」的基线证据。只在副本追加，
 * 夹具原文不动。
 */
const HOME_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const COUNT_ENTRY_YAML = [
  '      - title: 河岸展列',
  '        intro: 打开展列页，计数跟河岸子集走。',
  '        imageAssetId: null',
  '        target:',
  '          kind: page',
  '          pageId: 01JD8Q2W3X4Y5Z6A7B8C9DP002',
  '        showCount: true',
].join('\n');
const COUNT_ENTRY_MD = `${COUNT_ENTRY_YAML}\n`;

/** 固定提交时间（带时区偏移），保证夹具副本可复现。 */
const FIXED_DATE = '2026-01-01T08:00:00+08:00';

// Windows 上句柄释放有延迟，删目录要带重试（同 `tests/unit/skill-cli/helpers.ts`）。
rmSync(PROJECT_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
mkdirSync(dirname(PROJECT_DIR), { recursive: true });
cpSync(FIXTURE_DIR, PROJECT_DIR, { recursive: true });

// 1) 预设换本命令行指定的内置预设（T1 起多预设参数化），并登记 custom / 空态 /
//    gallery 空态页的双语地址。
const projectPath = join(PROJECT_DIR, 'project.json');
const project = JSON.parse(readFileSync(projectPath, 'utf8'));
project.site.preset = PRESET;
project.addresses['zh-CN'][CUSTOM_PAGE_ID] = CUSTOM_PAGE_ADDRESS;
project.addresses['en'][CUSTOM_PAGE_ID] = CUSTOM_PAGE_ADDRESS;
project.addresses['zh-CN'][EMPTY_PAGE_ID] = EMPTY_PAGE_ADDRESS;
project.addresses['en'][EMPTY_PAGE_ID] = EMPTY_PAGE_ADDRESS;
project.addresses['zh-CN'][GALLERY_EMPTY_PAGE_ID] = GALLERY_EMPTY_ADDRESS;
project.addresses['en'][GALLERY_EMPTY_PAGE_ID] = GALLERY_EMPTY_ADDRESS;
// 迁址样本先落旧地址（第一遍构建），两遍构建之间再改写为 new-address（见下方第 4 步）。
project.addresses['zh-CN'][MOVED_PAGE_ID] = MOVED_PAGE_OLD_ADDRESS;
project.addresses['en'][MOVED_PAGE_ID] = MOVED_PAGE_OLD_ADDRESS;
writeFileSync(projectPath, `${JSON.stringify(project, null, 2)}\n`, 'utf8');

// 2) custom / empty 页面文件（frontmatter 用 yaml 解析，格式照抄夹具页面）。
writeFileSync(
  join(PROJECT_DIR, 'content', 'pages', `${CUSTOM_PAGE_ID}.md`),
  CUSTOM_PAGE_MD,
  'utf8',
);
writeFileSync(join(PROJECT_DIR, 'content', 'pages', `${EMPTY_PAGE_ID}.md`), EMPTY_PAGE_MD, 'utf8');

// 2a) B2 S3：空合集（workIds 为空数组）+ gallery 空态页。合集 schema 对 workIds
//     只约束 id 形状不设下限（core-schema collection.ts），compose 对空合集产出
//     `works: []`，渲染层走 `worksList ?? emptyMessage` 的空态分支。
const collectionsPath = join(PROJECT_DIR, 'content', 'collections.json');
const collections = JSON.parse(readFileSync(collectionsPath, 'utf8'));
collections.push({
  id: GALLERY_EMPTY_COLLECTION_ID,
  parentId: null,
  name: '空合集',
  order: 0,
  workIds: [],
});
writeFileSync(collectionsPath, `${JSON.stringify(collections, null, 2)}\n`, 'utf8');
writeFileSync(
  join(PROJECT_DIR, 'content', 'pages', `${GALLERY_EMPTY_PAGE_ID}.md`),
  GALLERY_EMPTY_PAGE_MD,
  'utf8',
);
// 迁址样本页文件（正文注明当前地址，两遍构建间随地址一起重写）。
writeFileSync(
  join(PROJECT_DIR, 'content', 'pages', `${MOVED_PAGE_ID}.md`),
  movedPageMd(MOVED_PAGE_OLD_ADDRESS),
  'utf8',
);

// 2b) 首页目录追加「河岸展列」条目（见 COUNT_ENTRY_YAML 注）：插在目录 entries 的
//     最后一条之后、下一个模块（`  - type:`，两格缩进）或 frontmatter 收尾之前——
//     不能锚 `inNavigation:`（它在整个 modules 列表之后，插那里会把条目塞进
//     gallery 模块，YAML 直接解析失败，首跑已踩）。
const homePagePath = join(PROJECT_DIR, 'content', 'pages', `${HOME_PAGE_ID}.md`);
const homePageMd = readFileSync(homePagePath, 'utf8');
const entriesMarker = homePageMd.indexOf('    entries:');
if (entriesMarker < 0) {
  throw new Error(`首页 frontmatter 缺目录 entries，无法追加条目：${homePagePath}`);
}
const nextModuleMarker = homePageMd.indexOf('\n  - type:', entriesMarker);
const navMarker = homePageMd.indexOf('\ninNavigation:', entriesMarker);
const insertAt =
  nextModuleMarker >= 0 && (navMarker < 0 || nextModuleMarker < navMarker)
    ? nextModuleMarker + 1
    : navMarker + 1;
if (insertAt < 1) {
  throw new Error(`首页 frontmatter 既无后续模块也无 inNavigation 行：${homePagePath}`);
}
writeFileSync(
  homePagePath,
  `${homePageMd.slice(0, insertAt)}${COUNT_ENTRY_MD}${homePageMd.slice(insertAt)}`,
  'utf8',
);

// 2c) B2 S4：撤下 DP004（`kind: detail-preset` 结构占位页，地址 `detail`）——
//     `Page.withdrawn=true` 的产物是 `kind: 'withdrawn'` 说明页（compose-site.ts
//     的 `page.withdrawn` 分支），由 `renderWithdrawn` 渲染（不走模板，
//     build-shared.ts renderOne）。选这页是因为它零引用：撤下不影响任何既有
//     基线页面。只改副本，夹具原文不动。
const WITHDRAWN_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP004';
const withdrawnPagePath = join(PROJECT_DIR, 'content', 'pages', `${WITHDRAWN_PAGE_ID}.md`);
const withdrawnPageMd = readFileSync(withdrawnPagePath, 'utf8');
if (!withdrawnPageMd.includes('\nwithdrawn: false')) {
  throw new Error(`DP004 frontmatter 缺 withdrawn: false，无法置为撤下样本：${withdrawnPagePath}`);
}
writeFileSync(
  withdrawnPagePath,
  withdrawnPageMd.replace('\nwithdrawn: false', '\nwithdrawn: true'),
  'utf8',
);

// 3) git init + 固定身份与时间的一次提交（与另两个 prepare 同口径；构建本身
//    `noCommit: true` 不再提交，仓库只是让这份副本可被后续切片当项目操作）。
const env = { ...process.env, GIT_AUTHOR_DATE: FIXED_DATE, GIT_COMMITTER_DATE: FIXED_DATE };
const git = (args) => {
  execFileSync('git', args, { cwd: PROJECT_DIR, env, stdio: 'ignore' });
};
const identity = ['-c', 'user.name=visual-site', '-c', 'user.email=visual-site@example.invalid'];
git(['init', '-q']);
git([...identity, 'add', '-A']);
git([...identity, 'commit', '-q', '-m', 'fixture']);

// 4) 经 Vite SSR 加载器调内核（D-060 的 `@psb/source` 条件解析，同 serve.mjs）：
//    派生原图 → runBuild 产出 dist/<locale>/。条件取值照抄 vitest.config.ts——
//    ssr 侧故意不列 'import'（sharp 的 CJS 互操作会把 ESM 分支解析成命名空间）。
const vite = await createServer({
  root: REPO_ROOT,
  appType: 'custom',
  logLevel: 'error',
  server: {
    middlewareMode: true,
    // 只当「编译器」不当「观察者」：watcher 会对副本项目 dist/.staging/**
    // 持目录句柄，Windows 上把构建收尾的两次 rename 挡成确定性 EPERM（实测两次复现，
    // 关掉后通过）。这里不热更新任何东西，全量忽略是安全的。
    watch: { ignored: ['**'] },
  },
  resolve: { conditions: ['@psb/source', 'node', 'import'] },
  ssr: { resolve: { conditions: ['@psb/source', 'node'] } },
});
try {
  const entry = await vite.ssrLoadModule('/tests/visual/prepare-site.entry.ts');
  const originals = await entry.countOriginals(PROJECT_DIR);
  await entry.deriveOriginals(PROJECT_DIR);
  // cimaise 迁移 M4：两遍正式构建——第一遍落旧地址清单，改写迁址样本地址后第二遍
  // 从上一版 manifest 触发 moved-alias（compose-site.ts 的 prevManifest 分支，D-069）。
  const firstSummary = await entry.buildSite(REPO_ROOT, PROJECT_DIR);
  const movedProject = JSON.parse(readFileSync(projectPath, 'utf8'));
  movedProject.addresses['zh-CN'][MOVED_PAGE_ID] = MOVED_PAGE_NEW_ADDRESS;
  movedProject.addresses['en'][MOVED_PAGE_ID] = MOVED_PAGE_NEW_ADDRESS;
  writeFileSync(projectPath, `${JSON.stringify(movedProject, null, 2)}\n`, 'utf8');
  writeFileSync(
    join(PROJECT_DIR, 'content', 'pages', `${MOVED_PAGE_ID}.md`),
    movedPageMd(MOVED_PAGE_NEW_ADDRESS),
    'utf8',
  );
  const summary = await entry.buildSite(REPO_ROOT, PROJECT_DIR);
  process.stdout.write(
    `公开站夹具已就绪（preset=${PRESET}）：${PROJECT_DIR}\n原图派生：${String(originals)} 张；` +
      `第一遍（旧地址）：${firstSummary}；第二遍（迁址后）：${summary}\n`,
  );
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
} finally {
  await vite.close();
}
