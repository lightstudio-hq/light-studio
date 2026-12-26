/**
 * 换模板 e2e 夹具（B2 S5）——把 `tests/fixtures/typical` 副本按
 * full-frame / editorial-black / full-frame（换回）各构建一次，产物分别留在
 * `dist-fullframe/<locale>/`、`dist-editorial/<locale>/` 与
 * `dist-fullframe-again/<locale>/`，供 `template-swap.spec.ts` 做产物断言。
 *
 * 与 `tests/visual/prepare-site.mjs` 的三点差异：
 * 1. 逐预设构建、中间换模板：换版动作按产品语义只写 `project.json` 的
 *    `site.preset` 一个字段、不自动构建（`apps/studio/src/server/template.ts`
 *    头注三条边界之 2）——改完重建就是「换模板 → 构建」的完整链路；
 * 2. 副本增强保留五版式、空态与**地址/撤下状态**断言需要的部分：custom 页
 *    （夹具只有 home / gallery / about / detail 四种 kind，五版式缺 custom）、
 *    `modules: []` 的空态页、跟空合集的 gallery 空态页。cimaise 迁移 M6 起再补
 *    两个状态样本（与 visual prepare 同口径，都只改副本、夹具原文不动）：
 *    迁址样本页（DP008，零模块 custom 页，首版落 `old-address`，换画轨构建前
 *    改写为 `new-address`，经上一版 manifest 真实触发 `moved-alias` 旧地址页）与
 *    撤下样本（DP004 结构占位页置 `withdrawn: true`，产物落 `withdrawn` 说明页，
 *    build-output.md §9）。不追加目录计数条目；
 * 3. 各次构建共用一次 Vite SSR 会话（`prepare-site.entry.ts` 的 `runBuild`，
 *    Studio 构建同款）。**`dist/` 原位保留、用 `cpSync` 存档**（M6 起不再改名）：
 *    moved-alias 的上一版 manifest 从 `dist/<locale>/site-manifest.json` 读取
 *    （build-shared.ts 的 prevLocaleDir，D-069），改名会让后续构建都退化成
 *    「无上一版」；原位保留后 editorial-black 构建真实触发旧地址页、换回 full-frame 的构建
 *    按 D-034 结转别名，与真实用户「换模板 → 重建」的盘面一致。
 *
 * 由 spec 的 beforeAll 调用（不挂 webServer 命令链）：本夹具不与 Studio 服务
 * 共享目录、不抢 `.studio/session.json`，放 beforeAll 不踩配置求值的坑。
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'e2e-swap');
const FIXTURE_DIR = join(REPO_ROOT, 'tests', 'fixtures', 'typical');

const CUSTOM_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP005';
const CUSTOM_PAGE_MD = `---
id: ${CUSTOM_PAGE_ID}
kind: custom
parentId: null
title: 手记
intro:
  zh-CN: 自定义版式的叙事页。
  en: A narrative page.
modules:
  - type: section
    title: 夜航
    intro:
      zh-CN: 单图作品的一次夜间记录。
      en: A night study.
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

const EMPTY_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP006';
const EMPTY_PAGE_MD = `---
id: ${EMPTY_PAGE_ID}
kind: custom
parentId: null
title: 空态
intro:
  zh-CN: 空态页：正文没有配置任何模块。
  en: No module.
modules: []
inNavigation: false
order: 5
withdrawn: false
---

空态正文。
`;

const GALLERY_EMPTY_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP007';
const GALLERY_EMPTY_COLLECTION_ID = '01JD8Q2W3X4Y5Z6A7B8C9DC003';
const GALLERY_EMPTY_PAGE_MD = `---
id: ${GALLERY_EMPTY_PAGE_ID}
kind: gallery
parentId: null
title: 空展列
intro:
  zh-CN: gallery 版式空态。
  en: Gallery empty state.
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
 * cimaise 迁移 M6：旧地址页样本（地址两阶段变更 `old-address` → `new-address`）。
 * `moved-alias` 的真实触发路径是「上一版 manifest + 本轮同 id 地址变化」
 * （compose-site.ts 的 `input.prevManifest` 分支，D-069；首次构建没有上一版不生成）。
 * 链路设计成：full-frame 首版落旧地址 → 改写地址 → 画轨构建触发旧地址页 →
 * 换回 full-frame 按 D-034 结转别名。选零模块 custom 页且不进导航、不被引用：
 * 地址变化不影响任何其他页面的产物。只改副本，夹具原文不动。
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

/** 撤下样本：夹具的 DP004 结构占位页（地址 `detail`），置 `withdrawn: true`。 */
const WITHDRAWN_PAGE_ID = '01JD8Q2W3X4Y5Z6A7B8C9DP004';

function augmentCopy() {
  const projectPath = join(PROJECT_DIR, 'project.json');
  const project = JSON.parse(readFileSync(projectPath, 'utf8'));
  for (const [locale, id, addr] of [
    ['zh-CN', CUSTOM_PAGE_ID, 'notes'],
    ['en', CUSTOM_PAGE_ID, 'notes'],
    ['zh-CN', EMPTY_PAGE_ID, 'empty'],
    ['en', EMPTY_PAGE_ID, 'empty'],
    ['zh-CN', GALLERY_EMPTY_PAGE_ID, 'gallery-empty'],
    ['en', GALLERY_EMPTY_PAGE_ID, 'gallery-empty'],
    // 迁址样本先落旧地址（首版构建）；换画轨构建前由 main() 改写为 new-address。
    ['zh-CN', MOVED_PAGE_ID, MOVED_PAGE_OLD_ADDRESS],
    ['en', MOVED_PAGE_ID, MOVED_PAGE_OLD_ADDRESS],
  ]) {
    project.addresses[locale][id] = addr;
  }
  writeFileSync(projectPath, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
  writeFileSync(
    join(PROJECT_DIR, 'content', 'pages', `${CUSTOM_PAGE_ID}.md`),
    CUSTOM_PAGE_MD,
    'utf8',
  );
  writeFileSync(
    join(PROJECT_DIR, 'content', 'pages', `${EMPTY_PAGE_ID}.md`),
    EMPTY_PAGE_MD,
    'utf8',
  );
  writeFileSync(
    join(PROJECT_DIR, 'content', 'pages', `${MOVED_PAGE_ID}.md`),
    movedPageMd(MOVED_PAGE_OLD_ADDRESS),
    'utf8',
  );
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
  // 撤下样本（M6）：DP004 不进导航、不被任何目录条目或模块引用，撤下不改变
  // 其余页面的产物（与 visual prepare 同一条选页理由）。
  const withdrawnPagePath = join(PROJECT_DIR, 'content', 'pages', `${WITHDRAWN_PAGE_ID}.md`);
  const withdrawnPageMd = readFileSync(withdrawnPagePath, 'utf8');
  if (!withdrawnPageMd.includes('\nwithdrawn: false')) {
    throw new Error(
      `DP004 frontmatter 缺 withdrawn: false，无法置为撤下样本：${withdrawnPagePath}`,
    );
  }
  writeFileSync(
    withdrawnPagePath,
    withdrawnPageMd.replace('\nwithdrawn: false', '\nwithdrawn: true'),
    'utf8',
  );
}

const setPreset = (name) => {
  const projectPath = join(PROJECT_DIR, 'project.json');
  const project = JSON.parse(readFileSync(projectPath, 'utf8'));
  project.site.preset = name;
  writeFileSync(projectPath, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
};

async function main() {
  const projectPath = join(PROJECT_DIR, 'project.json');
  rmSync(PROJECT_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  mkdirSync(dirname(PROJECT_DIR), { recursive: true });
  cpSync(FIXTURE_DIR, PROJECT_DIR, { recursive: true });
  augmentCopy();
  setPreset('full-frame');

  const resolveFromStudio = createRequire(join(REPO_ROOT, 'apps', 'studio', 'package.json'));
  const vite = await import(pathToFileURL(resolveFromStudio.resolve('vite')).href);
  const server = await vite.createServer({
    root: REPO_ROOT,
    appType: 'custom',
    logLevel: 'error',
    // watcher 持句柄会把构建收尾 rename 挡成 EPERM（prepare-site.mjs 同坑，全量忽略）。
    server: { middlewareMode: true, watch: { ignored: ['**'] } },
    resolve: { conditions: ['@psb/source', 'node', 'import'] },
    ssr: { resolve: { conditions: ['@psb/source', 'node'] } },
  });
  try {
    const entry = await server.ssrLoadModule('/tests/visual/prepare-site.entry.ts');
    await entry.deriveOriginals(PROJECT_DIR);
    // M6 起：dist 原位保留（prevManifest 链），每次构建后 cpSync 存档。
    const archive = (name) => {
      cpSync(join(PROJECT_DIR, 'dist'), join(PROJECT_DIR, name), { recursive: true });
    };
    // ① full-frame 首版（迁址样本在 old-address；无上一版 manifest → 无旧地址页）。
    await entry.buildSite(REPO_ROOT, PROJECT_DIR);
    archive('dist-fullframe');
    // ② 换 editorial-black 前先把迁址样本改到新地址；本构建经上一版 manifest 触发 moved-alias。
    const movedProject = JSON.parse(readFileSync(projectPath, 'utf8'));
    movedProject.addresses['zh-CN'][MOVED_PAGE_ID] = MOVED_PAGE_NEW_ADDRESS;
    movedProject.addresses['en'][MOVED_PAGE_ID] = MOVED_PAGE_NEW_ADDRESS;
    writeFileSync(projectPath, `${JSON.stringify(movedProject, null, 2)}\n`, 'utf8');
    writeFileSync(
      join(PROJECT_DIR, 'content', 'pages', `${MOVED_PAGE_ID}.md`),
      movedPageMd(MOVED_PAGE_NEW_ADDRESS),
      'utf8',
    );
    setPreset('editorial-black'); // 换模板 = 产品语义的 site.preset 单字段改写
    await entry.buildSite(REPO_ROOT, PROJECT_DIR);
    archive('dist-editorial');
    // ③ 换回 full-frame 再构建：内容与地址保持一致，别名按 D-034 结转。
    setPreset('full-frame');
    await entry.buildSite(REPO_ROOT, PROJECT_DIR);
    archive('dist-fullframe-again');
    rmSync(join(PROJECT_DIR, 'dist'), {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 20,
    });
    process.stdout.write(
      'e2e 换模板夹具已就绪（full-frame / editorial-black / full-frame 换回各一份产物）\n',
    );
  } finally {
    await server.close();
  }
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
