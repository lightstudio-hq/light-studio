/**
 * W16 S5 性价比阶段子代理 B：v2 资源最小闭包 + 语言/页面隔离 + snapshot 保护矩阵。
 *
 * 覆盖面（`docs/dev/w16-s5-batch-resources-evidence.json` 的 `scenarios`）：
 * - B-RES-CLOSURE / B-RES-MANIFEST-BYTES：真实 `build` 后只复制被引用资源，
 *   `manifest.resources` 的 path/kind/sha256/bytes 与盘上字节一致，`page.resources`
 *   是 `manifest.resources` 的子集，`usedBy` 指向真实页面；
 * - B-RES-LOCALE-*：zh-CN / en-US 清单只含本语言的页与资源，页面 HTML 不串语言；
 * - B-RES-REJECT / B-RES-PRESERVE：review-only 块在 production build 中真实失败，
 *   诊断来自真实检查（`block.incompatible` + `reason: review-only`），旧 dist 逐文件
 *   SHA 不变、无 staging/trash 残留；
 * - B-RES-FRESH-*：从真实 manifest 取 `sourceFingerprints`，调用真实
 *   `computeBlockPageFreshness` 逐一验证五个 scope；
 * - B-RES-DRIFT：一次真实构建中内容字节漂移，`writeLocale` 的 snapshot 守卫报
 *   `build.stale`，旧 dist 字节保留；
 * - B-RES-RENAME-1/2：复用 `block-build-failures.test.ts` 的
 *   `vi.mock('node:fs/promises')` 方式，分别注入 `promote` 的两次 rename 失败，
 *   `written.ok === false`、旧 dist（页面 + manifest + v2 resources）逐文件 SHA 不变。
 *
 * 与既有测试的分工：`block-build.test.ts` 只断“旧 index.html 还在”，
 * `block-build-failures.test.ts` 只断逐文件 SHA；本文件额外把 v2
 * `site-manifest.json` / `manifest.resources` 的字节、`page.resources ⊆ resources`、
 * `usedBy` 与真实 HTML 引用关系、以及语言隔离纳入断言。夹具全部落在
 * `tests/.tmp/skill-cli/s5-batch-b-*`，每个用例唯一、`afterEach` 清理。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { cp, mkdir, readFile, readdir } from 'node:fs/promises';
import type * as FileSystem from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { computeBlockPageFreshness } from '../../../packages/compose/src/index.js';
import { SOURCE_FINGERPRINT_SCOPES } from '../../../packages/compose/src/fingerprints.js';
import {
  AssetSchema,
  ProjectV2Schema,
  SiteManifestV2Schema,
  type BlockInstance,
  type PageV2,
  type ProjectV2,
  type SiteManifestV2,
  type Work,
} from '../../../packages/core-schema/src/index.js';
import { sha256Hex } from '../../../packages/media/src/index.js';
import { writeFrontMatter, writeTextAtomic } from '../../../packages/project-io/src/index.js';
import { loadBlockSource } from '../../../packages/skill-cli/src/block-source.js';
import {
  loadBlockHistory,
  planBlockLocale,
} from '../../../packages/skill-cli/src/commands/block-build.js';
import { writeLocale } from '../../../packages/skill-cli/src/commands/build-shared.js';
import type { KernelDeps } from '../../../packages/skill-cli/src/index.js';
import { main } from '../../../packages/skill-cli/src/main.js';
import {
  BlockManifestSchema,
  FamilyManifestSchema,
  computeManifestDigest,
} from '../../../packages/templates/src/index.js';
import { S5_CSS, S5_HTML, S5_PAGE, S5_WORK } from '../../support/block-build-fixture.js';
import { deriveOriginals } from '../../visual/prepare-site.entry.js';
import {
  FAMILY_ID,
  FAMILY_VERSION,
  buildBlock,
  finalizeDigest,
  validFamilyManifest,
  writeTree,
} from '../templates/block-helpers.js';
import { TYPICAL_FIXTURE, freshDir, makeDeps, removeDir } from './helpers.js';

const BLOCK_ID = 's5-batch-res';
const HOME = S5_PAGE;
const GALLERY = '01JD8Q2W3X4Y5Z6A7B8C9D0E4A';
const W1 = S5_WORK;
const W2 = '01JD8Q2W3X4Y5Z6A7B8C9D0E2H';
const W3 = '01JD8Q2W3X4Y5Z6A7B8C9D0E2J';
const W4 = '01JD8Q2W3X4Y5Z6A7B8C9D0E2K';
const INSTANCES = ['01JD8Q2W3X4Y5Z6A7B8C9D0F01', '01JD8Q2W3X4Y5Z6A7B8C9D0F20'];
const CREATE_AT = '2026-10-18T00:00:00.000Z';

// 6 张 8×8 PNG 取自典型夹具：A1/A2/A4 被块引用，A3（作品 W3）、A5（组照成员）、
// A6（无引用）必须完全不出现在 dist 里。
const FIXTURE_ASSETS = AssetSchema.array().parse(
  JSON.parse(await readFile(join(TYPICAL_FIXTURE, 'content', 'assets.json'), 'utf8')) as unknown,
);
const A1 = FIXTURE_ASSETS[0]!;
const A2 = FIXTURE_ASSETS[1]!;
const A3 = FIXTURE_ASSETS[2]!;
const A4 = FIXTURE_ASSETS[3]!;
const A5 = FIXTURE_ASSETS[4]!;
const A6 = FIXTURE_ASSETS[5]!;

// ---- rename 注入（同 block-build-failures.test.ts）--------------------------------

const faults = vi.hoisted<{ rename: 'none' | 'first' | 'second' }>(() => ({ rename: 'none' }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FileSystem>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const from = String(args[0]).replaceAll('\\', '/');
      const to = String(args[1]).replaceAll('\\', '/');
      if (faults.rename === 'first' && to.includes('/.trash/'))
        throw Object.assign(new Error('injected promotion failure'), { code: 'ENOSPC' });
      // 只拦 promote 里“staging 目录 → 正式目录”的第二次 rename；原子写的
      // `*.tmp → 目标` 不拦（否则失败的就不是 promote 本身了）。
      if (faults.rename === 'second' && from.includes('/.staging/') && !from.endsWith('.tmp'))
        throw Object.assign(new Error('injected promotion failure'), { code: 'ENOSPC' });
      return actual.rename(...args);
    },
  };
});

const created: string[] = [];
afterEach(async () => {
  faults.rename = 'none';
  for (const root of created.splice(0)) await removeDir(root);
});

// ---- 夹具 -------------------------------------------------------------------------

function designInstance(instanceId: string, workIds: string[]): BlockInstance {
  return {
    source: 'design',
    instanceId,
    blockId: BLOCK_ID,
    blockVersion: FAMILY_VERSION,
    variantId: 'default',
    params: {},
    bindings: { content: { type: 'works', workIds } },
  };
}

function singleWork(id: string, title: string, assetId: string, en: string): Work {
  return {
    id,
    kind: 'single',
    title,
    text: { 'zh-CN': `${title}的中文正文。`, 'en-US': en },
    customFields: [],
    createdAt: CREATE_AT,
    withdrawn: false,
    assetId,
  };
}

function seriesWork(id: string, title: string, members: string[], cover: string): Work {
  return {
    id,
    kind: 'series',
    title,
    text: { 'zh-CN': `${title}的中文正文。`, 'en-US': `${title} in English.` },
    customFields: [],
    createdAt: CREATE_AT,
    withdrawn: false,
    members,
    coverAssetId: cover,
    sceneNotes: {},
  };
}

async function writeFamily(root: string): Promise<string> {
  const build = buildBlock({ id: BLOCK_ID, html: S5_HTML, css: S5_CSS });
  build.manifest.pageKinds = ['home', 'gallery', 'detail-preset'];
  build.manifest.inputs = [
    {
      name: 'content',
      type: 'works',
      required: true,
      role: 'content',
      localizable: false,
      expand: 'cover',
    },
  ];
  finalizeDigest(build.manifest);

  const family = validFamilyManifest();
  family.provenance.status = 'approved';
  family.blocks = [{ id: BLOCK_ID, version: FAMILY_VERSION, digest: build.manifest.digest }];
  family.digest = computeManifestDigest(family);

  await writeTree(join(root, 'templates', 'style-families', FAMILY_ID, FAMILY_VERSION), {
    'family.json': JSON.stringify(family, null, 2),
    [`blocks/${BLOCK_ID}/${FAMILY_VERSION}/index.html`]: S5_HTML,
    [`blocks/${BLOCK_ID}/${FAMILY_VERSION}/style.css`]: S5_CSS,
    [`blocks/${BLOCK_ID}/${FAMILY_VERSION}/block.json`]: JSON.stringify(build.manifest, null, 2),
  });
  return family.digest;
}

/**
 * 造一个隔离项目：2 语言 / 2 页 / 4 作品 / 6 素材（3 个从未被引用），
 * 风格族与块模板都写在项目内，构建不读任何共享注册表。
 */
async function resourceFixture(name: string): Promise<string> {
  const root = await freshDir(`s5-batch-b-${name}`);

  const assets = [A1, A2, A3, A4, A5, A6];
  await writeTextAtomic(join(root, 'content', 'assets.json'), JSON.stringify(assets));
  await writeTextAtomic(join(root, 'content', 'collections.json'), '[]');
  await mkdir(join(root, 'assets', 'originals'), { recursive: true });
  for (const asset of assets)
    await cp(join(TYPICAL_FIXTURE, asset.originalPath), join(root, asset.originalPath));
  await deriveOriginals(root);

  const works: Work[] = [
    singleWork(W1, '山径一', A1.id, 'First frame on the ridge.'),
    singleWork(W2, '山径二', A2.id, 'Second frame on the ridge.'),
    singleWork(W3, '未引用作品', A3.id, 'Never referenced.'),
    seriesWork(W4, '组照四', [A4.id, A5.id], A4.id),
  ];
  for (const work of works)
    await writeTextAtomic(
      join(root, 'content', 'works', `${work.id}.md`),
      writeFrontMatter(work, ''),
    );

  const familyDigest = await writeFamily(root);

  const pages: PageV2[] = [
    {
      id: HOME,
      kind: 'home',
      parentId: null,
      title: '首页',
      intro: { 'zh-CN': '中文首页导语。', 'en-US': 'English home intro.' },
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'neutral', footer: 'neutral' },
        blocks: [designInstance(INSTANCES[0]!, [W1]), designInstance(INSTANCES[1]!, [W4])],
      },
    },
    {
      id: GALLERY,
      kind: 'gallery',
      parentId: null,
      title: '画廊',
      intro: { 'zh-CN': '中文画廊导语。', 'en-US': 'English gallery intro.' },
      inNavigation: true,
      order: 1,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        chrome: { navigation: 'neutral', footer: 'neutral' },
        blocks: [designInstance(INSTANCES[0]!, [W2])],
      },
    },
  ];
  for (const page of pages)
    await writeTextAtomic(
      join(root, 'content', 'pages', `${page.id}.md`),
      writeFrontMatter(page, ''),
    );

  const project: ProjectV2 = {
    schemaVersion: 2,
    site: {
      name: 'S5 batch B',
      author: '测试作者',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en-US'],
      styleFamily: { id: FAMILY_ID, version: FAMILY_VERSION, digest: familyDigest },
      favicon: null,
      footer: { 'zh-CN': '页脚 中文', 'en-US': 'Footer EN' },
      basePath: '/photos',
    },
    settings: { params: { enabled: false } },
    navigation: [
      { pageId: HOME, label: { 'zh-CN': '首页', 'en-US': 'Home' }, order: 0 },
      { pageId: GALLERY, label: { 'zh-CN': '画廊', 'en-US': 'Gallery' }, order: 1 },
    ],
    addresses: {
      'zh-CN': { [HOME]: 'index', [GALLERY]: 'gallery' },
      'en-US': { [HOME]: 'index' },
    },
  };
  ProjectV2Schema.parse(project);
  await writeTextAtomic(join(root, 'project.json'), JSON.stringify(project, null, 2));
  return root;
}

// ---- 真实 build 与盘上断言 ---------------------------------------------------------

interface DiagnosticLike {
  readonly code: string;
  readonly severity: string;
  readonly params: Record<string, unknown>;
  readonly target?: { readonly kind: string; readonly id: string };
}

interface EnvelopeLike {
  readonly ok?: boolean;
  readonly errorKind?: string;
  readonly diagnostics?: readonly DiagnosticLike[];
  readonly params?: Record<string, unknown>;
}

interface BuildResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly envelope: EnvelopeLike;
}

async function runBuild(root: string, overrides: Partial<KernelDeps> = {}): Promise<BuildResult> {
  const { deps, out, err } = makeDeps(root, overrides);
  const code = await main(['build', '--root', root, '--no-commit'], deps);
  const text = out.join('');
  return {
    code,
    out: text,
    err: err.join(''),
    envelope: (text === '' ? {} : JSON.parse(text)) as EnvelopeLike,
  };
}

async function readManifest(root: string, locale: string): Promise<SiteManifestV2> {
  return SiteManifestV2Schema.parse(
    JSON.parse(await readFile(join(root, 'dist', locale, 'site-manifest.json'), 'utf8')) as unknown,
  );
}

async function listFiles(dir: string): Promise<string[]> {
  const result: string[] = [];
  const walk = async (current: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(current, entry.name), relative);
      else if (entry.isFile()) result.push(relative);
    }
  };
  await walk(dir, '');
  return result.sort();
}

async function tree(dir: string): Promise<Record<string, string>> {
  const files = await listFiles(dir);
  const snapshot: Record<string, string> = {};
  for (const file of files) {
    snapshot[file] = sha256Hex(await readFile(join(dir, ...file.split('/'))));
  }
  return snapshot;
}

async function subdirEntries(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch {
    return [];
  }
}

/**
 * v2 字节保护：清单声明的每个页面与资源都必须与盘上字节一致，
 * `page.resources` 必须是 `manifest.resources` 的子集，目录文件集必须恰好等于
 * 清单声明的集合（多一个文件 = 闭包泄漏）。
 */
async function assertV2Bytes(
  root: string,
  locale: string,
): Promise<{ manifest: SiteManifestV2; files: string[] }> {
  const manifest = await readManifest(root, locale);
  expect(manifest.schemaVersion).toBe(2);
  expect(manifest.renderContractVersion).toBe(3);
  expect(manifest.purpose).toBe('production');
  expect(manifest.locale).toBe(locale);

  const dir = join(root, 'dist', locale);
  for (const item of [...manifest.pages, ...manifest.resources]) {
    const bytes = await readFile(join(dir, ...item.path.split('/')));
    expect(bytes.byteLength, item.path).toBe(item.bytes);
    expect(sha256Hex(bytes), item.path).toBe(item.sha256);
  }

  const declared = new Set(manifest.resources.map((resource) => resource.path));
  for (const page of manifest.pages)
    for (const path of page.resources)
      expect(declared.has(path), `${page.id} → ${path}`).toBe(true);

  const expected = [
    ...new Set([
      ...manifest.pages.map((page) => page.path),
      ...manifest.resources.map((resource) => resource.path),
      'site-manifest.json',
      'sitemap.xml',
      'robots.txt',
    ]),
  ].sort();
  expect(await listFiles(dir)).toEqual(expected);
  return { manifest, files: expected };
}

// ---- 用例 -------------------------------------------------------------------------

describe('S5 v2 resource closure and snapshot protection', () => {
  it('B-RES-CLOSURE copies only used v2 resources and declares exact bytes', async () => {
    const root = await resourceFixture('closure');
    created.push(root);
    const built = await runBuild(root);
    expect(built.code, built.err).toBe(0);

    const { manifest } = await assertV2Bytes(root, 'zh-CN');

    const home = manifest.pages.find((page) => page.id === HOME);
    const gallery = manifest.pages.find((page) => page.id === GALLERY);
    expect(home?.blocks.map((block) => block.instanceId)).toEqual([INSTANCES[0], INSTANCES[1]]);
    expect(gallery?.blocks.map((block) => block.instanceId)).toEqual([INSTANCES[0]]);

    // 被引用素材只有 A1（单图）、A2（另一页单图）、A4（组照封面）；
    // A5（组照成员，expand:'cover' 不展开）与 A3/A6（无任何引用）不进闭包。
    expect(manifest.assets.map((asset) => asset.assetId).sort()).toEqual(
      [A1.id, A2.id, A4.id].sort(),
    );
    const unusedPrefixes = [A3, A5, A6].map((asset) => asset.sha256.slice(0, 12));
    const files = await listFiles(join(root, 'dist', 'zh-CN'));
    for (const prefix of unusedPrefixes) {
      expect(
        manifest.resources.every((resource) => !resource.path.includes(prefix)),
        prefix,
      ).toBe(true);
      expect(
        files.every((file) => !file.includes(prefix)),
        prefix,
      ).toBe(true);
    }

    const htmls = new Map<string, string>();
    for (const page of manifest.pages)
      htmls.set(
        page.id,
        await readFile(join(root, 'dist', 'zh-CN', ...page.path.split('/')), 'utf8'),
      );

    // page.resources 里的每一条都真的出现在该页 HTML 里（不是清单自说自话）。
    for (const page of manifest.pages)
      for (const path of page.resources)
        expect(htmls.get(page.id), `${page.id} → ${path}`).toContain(`/photos/zh-CN/${path}`);

    // usedBy 必须等于真实 HTML 引用该资源的页面集合。
    for (const resource of manifest.resources) {
      expect(['style', 'image', 'script']).toContain(resource.kind);
      expect(resource.path.startsWith('assets/')).toBe(true);
      expect(resource.usedBy.length, resource.path).toBeGreaterThan(0);
      const referencedBy = manifest.pages
        .filter((page) => htmls.get(page.id)?.includes(`/photos/zh-CN/${resource.path}`) === true)
        .map((page) => page.id)
        .sort();
      expect([...resource.usedBy].sort(), resource.path).toEqual(referencedBy);
    }

    // 每个进清单的图片资源都指向真实页面实例：A1→HOME、A2→GALLERY、A4→HOME。
    const homeImagePath = manifest.assets.find((asset) => asset.assetId === A1.id)?.files[0]?.path;
    const galleryImagePath = manifest.assets.find((asset) => asset.assetId === A2.id)?.files[0]
      ?.path;
    const coverImagePath = manifest.assets.find((asset) => asset.assetId === A4.id)?.files[0]?.path;
    expect(homeImagePath).toBeDefined();
    expect(galleryImagePath).toBeDefined();
    expect(coverImagePath).toBeDefined();
    expect(manifest.resources.find((resource) => resource.path === homeImagePath)?.usedBy).toEqual([
      HOME,
    ]);
    expect(
      manifest.resources.find((resource) => resource.path === galleryImagePath)?.usedBy,
    ).toEqual([GALLERY]);
    expect(manifest.resources.find((resource) => resource.path === coverImagePath)?.usedBy).toEqual(
      [HOME],
    );

    // 清单里的资源集合与实际文件集一一对应；每个素材只带一个派生档位进产物。
    const declared = new Set(manifest.resources.map((resource) => resource.path));
    for (const asset of manifest.assets) {
      expect(asset.files.length, asset.assetId).toBeGreaterThan(0);
      for (const file of asset.files) expect(declared.has(file.path), file.path).toBe(true);
    }
  });

  it('B-RES-LOCALE isolates pages and resources per locale', async () => {
    const root = await resourceFixture('locale');
    created.push(root);
    const built = await runBuild(root);
    expect(built.code, built.err).toBe(0);

    const zh = (await assertV2Bytes(root, 'zh-CN')).manifest;
    const en = (await assertV2Bytes(root, 'en-US')).manifest;

    expect(zh.pages.map((page) => page.id).sort()).toEqual([HOME, GALLERY].sort());
    expect(en.pages.map((page) => page.id)).toEqual([HOME]);
    expect(en.pages[0]?.address).toBe('index');

    const zhPaths = new Set(zh.resources.map((resource) => resource.path));
    const enPaths = new Set(en.resources.map((resource) => resource.path));
    // en 的资源和页面都只能是 zh 的子集；画廊专属资源不得泄漏。
    for (const path of enPaths) expect(zhPaths.has(path), path).toBe(true);
    expect(enPaths.size).toBeLessThan(zhPaths.size);

    const gallery = zh.pages.find((page) => page.id === GALLERY);
    const galleryOnly = (gallery?.resources ?? []).filter((path) => !enPaths.has(path));
    // 同一个设计块在两种语言都用了同一份样式，因此画廊独有的是它的图片资源。
    expect(galleryOnly.length).toBeGreaterThanOrEqual(1);
    for (const path of galleryOnly) expect(zhPaths.has(path), path).toBe(true);

    // A2 只被 zh 的画廊页使用：图片资源与 dist 文件都不得进 en。
    const a2Files = zh.assets.find((asset) => asset.assetId === A2.id)?.files ?? [];
    expect(a2Files.length).toBeGreaterThan(0);
    for (const file of a2Files) {
      expect(zhPaths.has(file.path), file.path).toBe(true);
      expect(enPaths.has(file.path), file.path).toBe(false);
    }
    expect(en.assets.map((asset) => asset.assetId).sort()).toEqual([A1.id, A4.id].sort());

    expect(await listFiles(join(root, 'dist', 'zh-CN'))).toContain('gallery/index.html');
    const enFiles = await listFiles(join(root, 'dist', 'en-US'));
    expect(enFiles).not.toContain('gallery/index.html');
    const a2Prefix = A2.sha256.slice(0, 12);
    expect(
      enFiles.every((file) => !file.includes(a2Prefix)),
      a2Prefix,
    ).toBe(true);

    // 页面 HTML 不串语言：导语与页脚严格取本语言，未发布的画廊页不出现在 en。
    const zhHome = await readFile(join(root, 'dist', 'zh-CN', 'index.html'), 'utf8');
    const enHome = await readFile(join(root, 'dist', 'en-US', 'index.html'), 'utf8');
    const zhGallery = await readFile(join(root, 'dist', 'zh-CN', 'gallery', 'index.html'), 'utf8');
    expect(zhHome).toContain('lang="zh-CN"');
    expect(zhHome).toContain('中文首页导语。');
    expect(zhHome).toContain('页脚 中文');
    expect(zhHome).not.toContain('English home intro.');
    expect(zhHome).not.toContain('Footer EN');
    expect(enHome).toContain('lang="en-US"');
    expect(enHome).toContain('English home intro.');
    expect(enHome).toContain('Footer EN');
    expect(enHome).toContain('>Home<');
    expect(enHome).not.toContain('中文首页导语。');
    expect(enHome).not.toContain('页脚 中文');
    expect(enHome).not.toContain('画廊');
    expect(enHome).not.toContain('中文画廊导语。');
    expect(zhGallery).toContain('中文画廊导语。');
    expect(zhGallery).not.toContain('English gallery intro.');
    expect(zhGallery).not.toContain('中文首页导语。');
  });

  /**
   * 把块来源改成 review-only（块 provenance=quarantined），并同步重算
   * block.json / family.json / project.site.styleFamily 三处摘要。族本身仍 approved，
   * 这样构建失败的唯一原因就是块的准入，而不是 digest/族准入。
   */
  async function makeBlockReviewOnly(root: string): Promise<void> {
    const familyRoot = join(root, 'templates', 'style-families', FAMILY_ID, FAMILY_VERSION);
    const blockPath = join(familyRoot, 'blocks', BLOCK_ID, FAMILY_VERSION, 'block.json');
    const block = BlockManifestSchema.parse(
      JSON.parse(await readFile(blockPath, 'utf8')) as unknown,
    );
    block.provenance.status = 'quarantined';
    block.digest = computeManifestDigest(block);
    await writeTextAtomic(blockPath, JSON.stringify(block, null, 2));

    const familyPath = join(familyRoot, 'family.json');
    const family = FamilyManifestSchema.parse(
      JSON.parse(await readFile(familyPath, 'utf8')) as unknown,
    );
    const entry = family.blocks[0];
    if (entry === undefined) throw new Error('family block entry missing');
    entry.digest = block.digest;
    family.digest = computeManifestDigest(family);
    await writeTextAtomic(familyPath, JSON.stringify(family, null, 2));

    const project = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
    );
    project.site.styleFamily = { id: FAMILY_ID, version: FAMILY_VERSION, digest: family.digest };
    await writeTextAtomic(join(root, 'project.json'), JSON.stringify(project, null, 2));
  }

  it('B-RES-REJECT fails production build on review-only block and preserves old dist bytes', async () => {
    const root = await resourceFixture('reject');
    created.push(root);
    const first = await runBuild(root);
    expect(first.code, first.err).toBe(0);

    const beforeZh = await tree(join(root, 'dist', 'zh-CN'));
    const beforeEn = await tree(join(root, 'dist', 'en-US'));
    const beforeManifest = await readFile(
      join(root, 'dist', 'zh-CN', 'site-manifest.json'),
      'utf8',
    );

    await makeBlockReviewOnly(root);
    const rejected = await runBuild(root);

    expect(rejected.code).toBe(1);
    expect(rejected.envelope).toMatchObject({ ok: false, errorKind: 'diagnostics' });
    const diagnostics = rejected.envelope.diagnostics ?? [];
    const rejection = diagnostics.find(
      (item) =>
        item.code === 'block.incompatible' &&
        item.severity === 'error' &&
        item.params['reason'] === 'review-only',
    );
    expect(rejection).toMatchObject({ target: { kind: 'page', id: HOME } });
    // 不只断状态码：诊断必须带真实块/实例信息，且目标页就是引用该块的页。
    const reviewOnly = diagnostics.filter(
      (item) => item.code === 'block.incompatible' && item.params['reason'] === 'review-only',
    );
    expect(reviewOnly.length).toBeGreaterThanOrEqual(1);
    expect(reviewOnly.every((item) => item.target?.kind === 'page')).toBe(true);
    expect(reviewOnly.some((item) => item.target?.id === HOME)).toBe(true);

    expect(await tree(join(root, 'dist', 'zh-CN'))).toEqual(beforeZh);
    expect(await tree(join(root, 'dist', 'en-US'))).toEqual(beforeEn);
    expect(await readFile(join(root, 'dist', 'zh-CN', 'site-manifest.json'), 'utf8')).toBe(
      beforeManifest,
    );
    expect(await subdirEntries(join(root, 'dist', '.staging'))).toEqual([]);
    expect(await subdirEntries(join(root, 'dist', '.trash'))).toEqual([]);

    // 旧合法 dist 不仅是“文件都在”，v2 resources/manifest 的字节也仍自洽。
    await assertV2Bytes(root, 'zh-CN');
    await assertV2Bytes(root, 'en-US');
  });

  it('B-RES-FRESH compares all five source fingerprint scopes against the real manifest', async () => {
    const root = await resourceFixture('fresh');
    created.push(root);
    const built = await runBuild(root);
    expect(built.code, built.err).toBe(0);

    const manifest = await readManifest(root, 'zh-CN');
    const fingerprints = manifest.sourceFingerprints;
    for (const scope of SOURCE_FINGERPRINT_SCOPES)
      expect(fingerprints[scope], scope).toMatch(/^[0-9a-f]{64}$/);

    expect(computeBlockPageFreshness({ fingerprints }, { fingerprints })).toEqual({
      state: 'fresh',
    });

    const flip = (value: string): string => (value.startsWith('0') ? '1' : '0') + value.slice(1);
    for (const scope of SOURCE_FINGERPRINT_SCOPES) {
      const altered: SiteManifestV2['sourceFingerprints'] = { ...fingerprints };
      altered[scope] = flip(fingerprints[scope]);
      expect(computeBlockPageFreshness({ fingerprints }, { fingerprints: altered }), scope).toEqual(
        { state: 'stale', scopes: [scope] },
      );
    }
  });

  it('B-RES-DRIFT reports build.stale when content drifts during a real build', async () => {
    const root = await resourceFixture('drift');
    created.push(root);
    const first = await runBuild(root);
    expect(first.code, first.err).toBe(0);
    const before = await readManifest(root, 'zh-CN');
    const beforeZh = await tree(join(root, 'dist', 'zh-CN'));
    const beforeEn = await tree(join(root, 'dist', 'en-US'));

    // `deps.newId` 在 `expected`（构建开始时的快照摘要）之后、写盘之前被调用一次。
    // 在这里改内容字节，等价于“构建过程中用户又保存了一次”：真实守卫必须报 stale。
    // 改标题（而不是只加空行）才能同时改变 manifest 的语义型 content 指纹。
    const workPath = join(root, 'content', 'works', `${W1}.md`);
    let mutated = false;
    const drifted = await runBuild(root, {
      newId: () => {
        if (!mutated) {
          mutated = true;
          const original = readFileSync(workPath, 'utf8');
          writeFileSync(workPath, original.replace('title: 山径一', 'title: 山径一·漂移'), 'utf8');
        }
        return '01JD8Q2W3X4Y5Z6A7B8C9D0F09';
      },
    });

    expect(mutated).toBe(true);
    expect(drifted.code).toBe(1);
    expect(drifted.envelope).toMatchObject({ ok: false, errorKind: 'diagnostics' });
    const stale = (drifted.envelope.diagnostics ?? []).find((item) => item.code === 'build.stale');
    expect(stale).toMatchObject({
      params: {
        scopes: 'content,project,templates,assets',
        manifestPath: 'dist/zh-CN/site-manifest.json',
      },
      target: { kind: 'artifact', id: 'dist/zh-CN' },
    });

    expect(await tree(join(root, 'dist', 'zh-CN'))).toEqual(beforeZh);
    expect(await tree(join(root, 'dist', 'en-US'))).toEqual(beforeEn);
    expect(await subdirEntries(join(root, 'dist', '.staging'))).toEqual([]);
    expect(await subdirEntries(join(root, 'dist', '.trash'))).toEqual([]);

    // 漂移内容确实进了指纹：清掉注入后重新构建成功，content scope 与旧清单不同。
    const rebuilt = await runBuild(root);
    expect(rebuilt.code, rebuilt.err).toBe(0);
    const after = await readManifest(root, 'zh-CN');
    expect(after.sourceFingerprints.content).not.toBe(before.sourceFingerprints.content);
    await assertV2Bytes(root, 'zh-CN');
  });

  it.each([
    { id: 'B-RES-RENAME-1', fault: 'first' as const },
    { id: 'B-RES-RENAME-2', fault: 'second' as const },
  ])('$id keeps every old dist byte when rename $fault fails', async ({ fault }) => {
    const root = await resourceFixture(`rename-${fault}`);
    created.push(root);
    const first = await runBuild(root);
    expect(first.code, first.err).toBe(0);

    const beforeZh = await tree(join(root, 'dist', 'zh-CN'));
    const beforeEn = await tree(join(root, 'dist', 'en-US'));
    const beforeManifest = await readFile(
      join(root, 'dist', 'zh-CN', 'site-manifest.json'),
      'utf8',
    );

    const loaded = await loadBlockSource(root, { toolVersion: '0.0.0-test' });
    if (!loaded.ok) throw new Error('fixture source failed');
    const { deps, err } = makeDeps(root);
    const ctx = { cwd: root, deps, json: true };
    const planned = planBlockLocale(ctx, {
      snapshot: loaded.snapshot,
      bundles: loaded.bundles,
      locale: 'zh-CN',
      buildId: '01JD8Q2W3X4Y5Z6A7B8C9D0F09',
      purpose: 'production',
      history: await loadBlockHistory(root),
      previousManifest: await readManifest(root, 'zh-CN'),
      // 本用例只测 promote 的 rename 失败；snapshot 漂移由 B-RES-DRIFT 单独覆盖。
      verifySourceSnapshot: () => Promise.resolve(true),
    });
    if (!planned.ok) throw new Error('fixture plan failed');

    faults.rename = fault;
    const written = await writeLocale(ctx, {
      root,
      distRoot: join(root, 'dist'),
      stamp: `s5-batch-b-${fault}`,
      plan: planned.value,
      assetFiles: loaded.snapshot.assetFiles ?? {},
      preview: false,
      quiet: true,
    });

    expect(written.ok).toBe(false);
    if (!written.ok)
      expect(written.failure).toMatchObject({
        errorKind: 'env',
        params: { reason: 'disk-full' },
      });
    // 错误必须来自真实 writer 的落盘阶段（stderr 由 writeLocale 的 note 产出）。
    expect(err.join('')).toContain('psb: 写 zh-CN 的产物失败');

    expect(await tree(join(root, 'dist', 'zh-CN'))).toEqual(beforeZh);
    expect(await tree(join(root, 'dist', 'en-US'))).toEqual(beforeEn);
    expect(await readFile(join(root, 'dist', 'zh-CN', 'site-manifest.json'), 'utf8')).toBe(
      beforeManifest,
    );
    expect(await subdirEntries(join(root, 'dist', '.staging'))).toEqual([]);
    expect(await subdirEntries(join(root, 'dist', '.trash'))).toEqual([]);

    // 与既有 rename 用例的区分：旧 dist 的 v2 resources/manifest 字节仍逐条自洽。
    await assertV2Bytes(root, 'zh-CN');
    await assertV2Bytes(root, 'en-US');
  });
});
