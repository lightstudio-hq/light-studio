/**
 * W16 S7 P3 · CLI 七写动作 15 分支的受控算法回归（W03/W04）。
 *
 * ⚠️⚠️ 本文件是「**局部受控**权限下的既有业务算法回归」，**不证明真实 v2 / CLI
 * 写权限已开放**（真实 v1 被新版本门拒绝、真实合法 v2 仍被 CLI 锁外
 * `versionGate`（supported = 1）与 `resolveWritePermission` 拒绝，这两条由
 * `cli-source-write-guard.test.ts` 在**零产品模块 mock 的真实 `main(argv, deps)`
 * 入口**上固定；本文件与 `work-collection-create-algorithm.test.ts` 同属受控层），
 * 也不解决 / 裁决 Q03 / P-A / G09 / Q08。
 *
 * 本文件仍走**真实 `main(argv, deps)` 入口**（信封 `code` / `ok` / `value` /
 * `diagnostics` / `usage` / `precondition` 全部由生产 `emit` 产生），但通过下列
 * **四类、且仅四类**模块级局部替身放行「旧上限层」，使合法 v2 盘面能够到达
 * **真实的新 CLI 源写门**（`cliSourceWriteGate`，不 mock）：
 *
 * 1. `packages/skill-cli/src/project.js` 的 `versionGate`：锁外旧版本上限
 *    （`SUPPORTED_SCHEMA_VERSION = 1`）对合法 v2 会回 `version/6`，替身放行到锁层；
 * 2. `packages/skill-cli/src/lock.js` 的 `withWriteLock`：只放行锁权限层，直接
 *    执行回调（产品 `.lock` / `resolveWritePermission` / 权限判定器**不改**；
 *    真实锁层对 v2 的拒绝属静态代码依据，本文件不对锁层做直接实测）；
 * 3. `packages/skill-cli/src/project.js` 的 `loadLayers` / `loadLayersTolerant`：
 *    **版本适配替身**，每次调用都经 `actual.loadContentTolerant(root)` +
 *    `actual.loadAssetFiles(root, assets)` **动态真实读盘**（不静态缓存集合 /
 *    作品 / 资产，连续操作能看到上次写入），项目元数据复用**预备阶段（磁盘仍是
 *    v1 时）`actual.readProject` 的真实读取结果**；
 * 4. `packages/project-io/src/index.js` 的 `readProject`：link nav 必需的旧
 *    v1-only 读取适配——v1 盘面透传 `actual.readProject` 真实读取，合法 v2 盘面
 *    回预备阶段真实 v1 元数据视图（含原夹具 `navigation` / `addresses`）。
 *
 * **一律不 mock**：`readProjectDocument`、新源写门 `cliSourceWriteGate`、业务与
 * schema 校验、`newId` / `now`、真实写函数（`writeTextAtomic` / `writeFrontMatter` /
 * `writeProject` / `moveWorkToTrash` / `moveCollectionToTrash` / `set*Withdrawn`）、
 * `commitChanges`、Git / 回收区 / `.trash/manifest.json` / `gitLog`。三类 mock
 * 均用 `...(await importOriginal())` 展开保留其余真实导出。
 *
 * **降版声明（link nav，与 `template-write-algorithm.test.ts` 同款裁定）**：
 * `--nav` 正向在合法 v2 盘面上经真实门放行后，产品既有 `writeProject` 是
 * **v1-only 写手**，`parseProjectDocument` 会把 `project.json` 写回
 * `schemaVersion: 1` 的形状。本文件在 ⑨ 正向用例里**显式断言**这一落盘结果
 * （非静默）。该用例仅记录受控环境旧算法行为，**不证明真实 v2 换版已开放，
 * 不代表批准 v2 降版政策**；生产 `writeProject` 不改、用例不删。
 *
 * **迁移说明**：原 `content-commands.test.ts` 16 个、`link-set.test.ts` 11 个
 * 写动作 `it`（共 27 例）在合法 v1 盘面被新门先拒（`migration-first-fail.log`
 * 的 27 failed），其**业务断言逐条保留**迁入本受控环境，改跑合法 v2 夹具。
 * 原两文件保留的 14 例（只读 `content list` / `show`、解析层 `usage`、hide
 * 首页与 page 不存在的锁外检查）不迁，仍在新门下以真实入口通过。
 * 末尾 v1 对照锚证明**同一替身之下真实新门仍在**（门先于 loader 拒写），
 * 另设连续操作验证 loader 替身每次新鲜读盘。`lock-matrix.test.ts` 的 4 处
 * 只算夹具准备调整（直写 `content/collections.json`），不属本文件迁移范围。
 */

import { existsSync, readFileSync } from 'node:fs';
import { cp, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Asset } from '../../../packages/core-schema/src/index.js';
import { gitInit, gitLog } from '../../../packages/git-service/src/index.js';
import type { ContentLayers } from '../../../packages/skill-cli/src/project.js';
import {
  canonicalJson,
  readFrontMatter,
  readPageDocuments,
  readProject,
  readProjectDocument,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '../../../packages/project-io/src/index.js';
import { main } from '../../../packages/skill-cli/src/main.js';
import { freshDir, makeDeps, MINIMAL_FIXTURE, removeDir, TYPICAL_FIXTURE } from './helpers.js';

// —— 受控共享状态：预备期真实 v1 项目视图、loader 替身调用记录 ——
const h = vi.hoisted(() => {
  return {
    /** 预备阶段（磁盘 v1 时）`actual.readProject` 的真实读取结果，按 root 复用。 */
    v1Projects: new Map<string, unknown>(),
    /** loader 版本适配替身每次调用的 root（新鲜读取证据 + 对照锚零调用证据）。 */
    loaderCalls: [] as string[],
  };
});

/** `project.js` 真实 loader 的最小类型面（不用 `import()` 类型注解，满足 lint）。 */
interface ProjectJsActual {
  readonly loadContentTolerant: (
    root: string,
  ) => Promise<{ readonly value: ContentLayers; readonly issues: readonly unknown[] }>;
  readonly loadAssetFiles: (root: string, assets: readonly Asset[]) => Promise<unknown>;
}

/** 组装与生产 `ProjectLayers` 同形的层（内容全部来自本次动态真实读盘）。 */
async function assembleLayers(
  actual: ProjectJsActual,
  root: string,
): Promise<{ readonly layers: Record<string, unknown>; readonly issues: readonly unknown[] }> {
  h.loaderCalls.push(root);
  const loaded = await actual.loadContentTolerant(root);
  const project = h.v1Projects.get(root);
  if (project === undefined) {
    throw new Error(`loader 版本适配替身：root 未做预备阶段真实 v1 读取：${root}`);
  }
  return {
    layers: {
      root,
      project,
      works: loaded.value.works,
      pages: loaded.value.pages,
      assets: loaded.value.assets,
      collections: loaded.value.collections,
      sourceFiles: loaded.value.sourceFiles,
      assetFiles: await actual.loadAssetFiles(root, loaded.value.assets),
    },
    issues: loaded.issues,
  };
}

// 替身 1 + 3：`project.js` 的锁外旧版本上限与两个 loader 的版本适配。
vi.mock('../../../packages/skill-cli/src/project.js', async (importOriginal) => {
  const original = await importOriginal();
  const actual = original as ProjectJsActual;
  return {
    ...(actual as unknown as Record<string, unknown>),
    versionGate: (_root: string): Promise<null> => Promise.resolve(null),
    loadLayers: async (root: string): Promise<unknown> => {
      const { layers, issues } = await assembleLayers(actual, root);
      if (issues.length > 0) {
        return { ok: false, failure: { errorKind: 'schema', issues } };
      }
      return { ok: true, value: layers };
    },
    loadLayersTolerant: async (root: string): Promise<unknown> => {
      const { layers, issues } = await assembleLayers(actual, root);
      return { ok: true, layers, issues };
    },
  };
});

// 替身 2：只放行锁权限层，直接执行回调；`...actual` 保留其余真实导出。
vi.mock('../../../packages/skill-cli/src/lock.js', async (importOriginal) => {
  const original = await importOriginal();
  const actual = original as Record<string, unknown>;
  return {
    ...actual,
    withWriteLock: async <T>(
      _root: string,
      _context: unknown,
      _options: unknown,
      fn: () => Promise<T>,
    ): Promise<{ readonly ok: true; readonly value: T }> => ({ ok: true, value: await fn() }),
  };
});

// 替身 4：link nav 必需的旧 v1-only `readProject` 适配；`readProjectDocument`
// 与其它真实写函数一律不替换（新门读的是真实 `readProjectDocument`）。
vi.mock('../../../packages/project-io/src/index.js', async (importOriginal) => {
  const original = await importOriginal();
  const actual = original as {
    readonly readProjectDocument: typeof readProjectDocument;
    readonly readProject: typeof readProject;
  };
  return {
    ...(actual as unknown as Record<string, unknown>),
    readProject: async (root: string): Promise<unknown> => {
      const document = await actual.readProjectDocument(root);
      if (!document.ok || document.value.kind !== 'v2') {
        return actual.readProject(root);
      }
      const captured = h.v1Projects.get(root);
      if (captured === undefined) {
        throw new Error(`readProject 版本适配替身：root 未做预备阶段真实 v1 读取：${root}`);
      }
      return { ok: true, value: captured };
    },
  };
});

// —— 夹具常量（两原文件原值合并，逐字保留断言里的 id） ——
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';
const ASSET_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E1F';
const ABSENT_ID = '01JD8Q2W3X4Y5Z6A7B8C9DFFFF';
const C_ROOT = '01JD8Q2W3X4Y5Z6A7B8C9DC001';
const C_CHILD = '01JD8Q2W3X4Y5Z6A7B8C9DC002';
const W1 = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const P_HOME = '01JD8Q2W3X4Y5Z6A7B8C9DP001';
const MIN_HOME = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const NEW_PAGE = '01JD8Q2W3X4Y5Z6A7B8C9DAAAA';
const ABSENT_PAGE = '01JD8Q2W3X4Y5Z6A7B8C9DBBBB';

interface Envelope {
  readonly exitCode: number;
  readonly ok: boolean;
  readonly value?: Record<string, unknown>;
  readonly errorKind?: string;
  readonly diagnostics?: readonly { code: string }[];
  readonly usage?: { readonly arg: string };
  readonly precondition?: { readonly reason: string; readonly path?: string };
}

/** 跨调用递增的 ULID：与原 `content-commands.test.ts` 同款，避免同用例撞 id。 */
let idCounter = 0;
const nextId = (): string => {
  idCounter += 1;
  return `01JD8Q2W3X4Y5Z6A7B8C9DN${String(idCounter).padStart(3, '0')}`.slice(0, 26);
};

async function run(argv: string[], cwd: string): Promise<{ code: number; envelope: Envelope }> {
  const { deps, out } = makeDeps(cwd, { newId: nextId });
  const code = await main([...argv], deps);
  return { code, envelope: JSON.parse(out.join('')) as Envelope };
}

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeDir(dir);
  }
});

interface RawProject {
  readonly site: {
    readonly name: string;
    readonly author: string;
    readonly sourceLocale: string;
    readonly locales: readonly string[];
    readonly footer: Record<string, string>;
    readonly basePath: string;
  };
  readonly settings: { readonly params: { readonly enabled: boolean } };
  // 与 `writeProjectV2` 的第二参数同形：导航项必须带 `label` / `order`。
  readonly navigation: Parameters<typeof writeProjectV2>[1]['navigation'];
  readonly addresses: Record<string, Record<string, string>>;
}

/**
 * 受控 root：复制 minimal / typical 夹具 → **预备阶段真实 v1 读取**（捕获项目
 * 元数据视图，供 link nav 与 loader 替身复用）→ 可选显式换合法 v2 项目文档
 * （保留原夹具 `navigation` / `addresses` / `settings` / `footer`，site 的
 * `preset` 按 v2 schema 换成 `styleFamily`）→ 真实 `gitInit`。
 */
async function controlled(
  name: string,
  source: 'minimal' | 'typical',
  upgradeToV2: boolean,
): Promise<string> {
  const root = await freshDir(name);
  const fixtureDir = source === 'minimal' ? MINIMAL_FIXTURE : TYPICAL_FIXTURE;
  for (const entry of await readdir(fixtureDir)) {
    await cp(join(fixtureDir, entry), join(root, entry), { recursive: true });
  }
  const real = await readProject(root);
  if (!real.ok) {
    throw new Error(`预备阶段真实 v1 读取失败：${JSON.stringify(real)}`);
  }
  h.v1Projects.set(root, real.value);
  const original = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as RawProject;
  if (upgradeToV2) {
    await writeProjectV2(root, {
      schemaVersion: 2,
      site: {
        name: original.site.name,
        author: original.site.author,
        sourceLocale: original.site.sourceLocale,
        locales: [...original.site.locales],
        styleFamily: { id: 'legacy', version: '1.0.0', digest: '0'.repeat(64) },
        favicon: null,
        footer: { ...original.site.footer },
        basePath: original.site.basePath,
      },
      settings: { params: { enabled: original.settings.params.enabled } },
      navigation: original.navigation.map((item) => ({ ...item })),
      addresses: Object.fromEntries(
        Object.entries(original.addresses).map(([locale, entries]) => [locale, { ...entries }]),
      ),
    });
    const pageDocs = await readPageDocuments(root);
    for (const pageDoc of pageDocs) {
      if (pageDoc.kind !== 'v1') {
        continue;
      }
      const { modules: _ignored, ...rest } = pageDoc.value;
      void _ignored;
      await writeTextAtomic(
        pageDoc.path,
        writeFrontMatter(
          {
            ...rest,
            layout: {
              mode: 'blocks',
              blocks: [],
              chrome: { navigation: 'auto', footer: 'auto' },
            },
          },
          pageDoc.body,
        ),
      );
    }
  }
  const initialized = await gitInit(root);
  expect(initialized.ok).toBe(true);
  dirs.push(root);
  return root;
}

/** 往项目里写一页引用作品的页面（fixed 模块；或 follow 合集）。 */
async function addPage(dir: string, pageId: string, front: string): Promise<void> {
  await writeFile(
    join(dir, 'content', 'pages', `${pageId}.md`),
    `---\n${front}\n---\n\n正文。\n`,
    'utf8',
  );
}

/** minimal 夹具只有首页一页；导航测试统一先补一页游离页面。 */
async function addSparePage(dir: string, pageId: string): Promise<void> {
  await writeFile(
    join(dir, 'content', 'pages', `${pageId}.md`),
    [
      '---',
      `id: ${pageId}`,
      'kind: custom',
      'parentId: null',
      'title: 新页',
      'intro: {}',
      'layout:',
      '  mode: blocks',
      '  blocks: []',
      '  chrome:',
      '    navigation: auto',
      '    footer: auto',
      'inNavigation: false',
      'order: 9',
      'withdrawn: false',
      '---',
      '',
      '正文。',
      '',
    ].join('\n'),
    'utf8',
  );
}

function loaderCallsFor(root: string): number {
  return h.loaderCalls.filter((entry) => entry === root).length;
}

function resetLoaderCallsFor(root: string): void {
  h.loaderCalls = h.loaderCalls.filter((entry) => entry !== root);
}

// ───────────────────────── 迁移自 content-commands.test.ts 的 16 例 ─────────────────────────

describe('受控 v2 夹具 · ③ content work create（原业务断言逐条保留）', () => {
  it('happy：单素材建 single 骨架并进合集 workIds，恰好一笔提交', async () => {
    const dir = await controlled('algo-work-create', 'minimal', true);
    const collection = await run(['content', 'collection', 'create', '--root', dir], dir);
    expect(collection.code).toBe(0);
    const collectionId = String(collection.envelope.value?.['id']);

    const { code, envelope } = await run(
      [
        'content',
        'work',
        'create',
        '--root',
        dir,
        '--collection',
        collectionId,
        '--assets',
        ASSET_ID,
      ],
      dir,
    );
    expect(code).toBe(0);
    const id = String(envelope.value?.['id']);
    expect(envelope.value?.['path']).toBe(`content/works/${id}.md`);
    expect(existsSync(join(dir, 'content', 'works', `${id}.md`))).toBe(true);

    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as { id: string; workIds: string[] }[];
    expect(collections[0]?.workIds).toContain(id);

    const front = readFrontMatter(
      readFileSync(join(dir, 'content', 'works', `${id}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(front['kind']).toBe('single');
    expect(front['title']).toBe('未命名作品');

    const log = await gitLog(dir, { limit: 5 });
    expect(log.ok && log.value.length === 2).toBe(true); // collection create + work create
    const subjects = (log.ok ? log.value : []).map((entry) => entry.summary);
    expect(subjects.some((s) => s.startsWith(`psb content work create: ${id}`))).toBe(true);
  }, 30_000);

  it('happy：多个素材按参数顺序建 series', async () => {
    const dir = await controlled('algo-work-create-series', 'minimal', true);
    const collection = await run(['content', 'collection', 'create', '--root', dir], dir);
    const collectionId = String(collection.envelope.value?.['id']);
    const { code, envelope } = await run(
      [
        'content',
        'work',
        'create',
        '--root',
        dir,
        '--collection',
        collectionId,
        '--assets',
        `${ASSET_ID},${ASSET_ID}`,
      ],
      dir,
    );
    expect(code).toBe(0);
    const id = String(envelope.value?.['id']);
    const front = readFrontMatter(
      readFileSync(join(dir, 'content', 'works', `${id}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(front['kind']).toBe('series');
    expect(front['members']).toEqual([ASSET_ID, ASSET_ID]);
  });

  it('参数错：缺 --assets → usage；素材不存在 → precondition not-found', async () => {
    const dir = await controlled('algo-work-create-bad', 'minimal', true);
    const collection = await run(['content', 'collection', 'create', '--root', dir], dir);
    const collectionId = String(collection.envelope.value?.['id']);

    const noAssets = await run(
      ['content', 'work', 'create', '--root', dir, '--collection', collectionId],
      dir,
    );
    expect(noAssets.code).toBe(2);
    expect(noAssets.envelope.errorKind).toBe('usage');
    expect(noAssets.envelope.usage?.arg).toBe('--assets');

    const ghostAsset = await run(
      [
        'content',
        'work',
        'create',
        '--root',
        dir,
        '--collection',
        collectionId,
        '--assets',
        ABSENT_ID,
      ],
      dir,
    );
    expect(ghostAsset.code).toBe(2);
    expect(ghostAsset.envelope.precondition?.reason).toBe('not-found');
  });

  it('合集不存在 → precondition not-found 退出码 2', async () => {
    const dir = await controlled('algo-work-create-nocollection', 'minimal', true);
    const { code, envelope } = await run(
      ['content', 'work', 'create', '--root', dir, '--collection', ABSENT_ID, '--assets', ASSET_ID],
      dir,
    );
    expect(code).toBe(2);
    expect(envelope.precondition?.reason).toBe('not-found');
  });
});

describe('受控 v2 夹具 · ④ content work delete（原业务断言逐条保留）', () => {
  it('happy：移入回收区 + manifest 追加 + 恰好一笔 subject 带标题的提交', async () => {
    const dir = await controlled('algo-work-delete', 'minimal', true);
    const { code, envelope } = await run(
      ['content', 'work', 'delete', '--root', dir, '--id', WORK_ID],
      dir,
    );
    expect(code).toBe(0);
    const trashPath = String(envelope.value?.['trashPath']);
    expect(trashPath).toBe(`.trash/content/works/${WORK_ID}.md`);
    expect(existsSync(join(dir, 'content', 'works', `${WORK_ID}.md`))).toBe(false);
    expect(existsSync(join(dir, '.trash', 'content', 'works', `${WORK_ID}.md`))).toBe(true);

    const manifest = JSON.parse(readFileSync(join(dir, '.trash', 'manifest.json'), 'utf8')) as {
      kind: string;
      id: string;
      commit: string;
    }[];
    expect(manifest).toHaveLength(1);
    expect(manifest[0]?.id).toBe(WORK_ID);
    expect(manifest[0]?.commit).not.toBe('');

    const log = await gitLog(dir, { limit: 5 });
    const subjects = (log.ok ? log.value : []).map((entry) => entry.summary);
    expect(subjects.some((s) => s.startsWith('psb content work delete: 第一张照片'))).toBe(true);
  });

  it('被页面引用时拒绝：退出码 1，diagnostics 用既有 work.missing，文件不动', async () => {
    const dir = await controlled('algo-work-delete-blocked', 'minimal', true);
    await addPage(
      dir,
      ABSENT_ID,
      [
        `id: ${ABSENT_ID}`,
        'kind: gallery',
        'parentId: null',
        'title: 引用页',
        'intro: {}',
        'modules:',
        '  - type: gallery',
        '    title: 固定',
        '    source:',
        '      mode: fixed',
        `      workIds: [${WORK_ID}]`,
        'inNavigation: false',
        'order: 9',
        'withdrawn: false',
      ].join('\n'),
    );
    const { code, envelope } = await run(
      ['content', 'work', 'delete', '--root', dir, '--id', WORK_ID],
      dir,
    );
    expect(code).toBe(1);
    expect(envelope.errorKind).toBe('diagnostics');
    expect(envelope.diagnostics?.map((d) => d.code)).toEqual(['work.missing']);
    expect(existsSync(join(dir, 'content', 'works', `${WORK_ID}.md`))).toBe(true);
  });

  it('参数错：缺 --id → usage；id 不存在 → precondition not-found', async () => {
    const dir = await controlled('algo-work-delete-bad', 'minimal', true);
    const missing = await run(['content', 'work', 'delete', '--root', dir], dir);
    expect(missing.code).toBe(2);
    expect(missing.envelope.usage?.arg).toBe('--id');

    const ghost = await run(['content', 'work', 'delete', '--root', dir, '--id', ABSENT_ID], dir);
    expect(ghost.code).toBe(2);
    expect(ghost.envelope.precondition?.reason).toBe('not-found');
  });
});

describe('受控 v2 夹具 · ⑤ content collection create（原业务断言逐条保留）', () => {
  it('happy：缺省名「未命名合集」，--parent 落 parentId', async () => {
    const dir = await controlled('algo-collection-create', 'minimal', true);
    const root = await run(['content', 'collection', 'create', '--root', dir], dir);
    expect(root.code).toBe(0);
    const rootId = String(root.envelope.value?.['id']);
    expect(root.envelope.value?.['parentId']).toBeNull();
    expect(root.envelope.value?.['path']).toBe('content/collections.json');

    const child = await run(
      ['content', 'collection', 'create', '--root', dir, '--parent', rootId],
      dir,
    );
    expect(child.code).toBe(0);
    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as { id: string; name: string; parentId: string | null }[];
    expect(collections).toHaveLength(2);
    expect(collections[0]?.name).toBe('未命名合集');
    expect(collections[1]?.parentId).toBe(rootId);
  });

  it('参数错：--parent 形状非法 → usage；父不存在 → precondition not-found', async () => {
    const dir = await controlled('algo-collection-create-bad', 'minimal', true);
    const malformed = await run(
      ['content', 'collection', 'create', '--root', dir, '--parent', 'oops'],
      dir,
    );
    expect(malformed.code).toBe(2);
    expect(malformed.envelope.errorKind).toBe('usage');

    const ghost = await run(
      ['content', 'collection', 'create', '--root', dir, '--parent', ABSENT_ID],
      dir,
    );
    expect(ghost.code).toBe(2);
    expect(ghost.envelope.precondition?.reason).toBe('not-found');
  });
});

describe('受控 v2 夹具 · ⑥ content collection delete（原业务断言逐条保留）', () => {
  it('happy：单实体快照落回收区，成员作品原地保留，manifest 追加', async () => {
    const dir = await controlled('algo-collection-delete', 'minimal', true);
    const created = await run(['content', 'collection', 'create', '--root', dir], dir);
    const collectionId = String(created.envelope.value?.['id']);
    await run(
      [
        'content',
        'work',
        'create',
        '--root',
        dir,
        '--collection',
        collectionId,
        '--assets',
        ASSET_ID,
      ],
      dir,
    );

    const { code, envelope } = await run(
      ['content', 'collection', 'delete', '--root', dir, '--id', collectionId],
      dir,
    );
    expect(code).toBe(0);
    expect(envelope.value?.['trashPath']).toBe(`.trash/content/collections/${collectionId}.json`);
    expect(envelope.value?.['name']).toBe('未命名合集');
    const detached = envelope.value?.['detached'] as string[];
    expect(detached.length).toBe(1);

    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as unknown[];
    expect(collections).toHaveLength(0);
    expect(existsSync(join(dir, 'content', 'works', `${detached[0]}.md`))).toBe(true);
    expect(existsSync(join(dir, '.trash', 'content', 'collections', `${collectionId}.json`))).toBe(
      true,
    );
  });

  it('有子合集时拒绝：退出码 1 + collection.has_children', async () => {
    const dir = await controlled('algo-collection-delete-children', 'minimal', true);
    const root = await run(['content', 'collection', 'create', '--root', dir], dir);
    const rootId = String(root.envelope.value?.['id']);
    await run(['content', 'collection', 'create', '--root', dir, '--parent', rootId], dir);

    const { code, envelope } = await run(
      ['content', 'collection', 'delete', '--root', dir, '--id', rootId],
      dir,
    );
    expect(code).toBe(1);
    expect(envelope.diagnostics?.map((d) => d.code)).toEqual(['collection.has_children']);
  });

  it('被 follow 模块引用时拒绝：退出码 1 + collection.delete_blocked_by_page', async () => {
    const dir = await controlled('algo-collection-delete-follow', 'minimal', true);
    const created = await run(['content', 'collection', 'create', '--root', dir], dir);
    const collectionId = String(created.envelope.value?.['id']);
    await addPage(
      dir,
      ABSENT_ID,
      [
        `id: ${ABSENT_ID}`,
        'kind: gallery',
        'parentId: null',
        'title: 跟随页',
        'intro: {}',
        'modules:',
        '  - type: gallery',
        '    title: 跟随',
        '    source:',
        '      mode: follow',
        `      collectionId: ${collectionId}`,
        '      includeDescendants: false',
        'inNavigation: false',
        'order: 9',
        'withdrawn: false',
      ].join('\n'),
    );

    const { code, envelope } = await run(
      ['content', 'collection', 'delete', '--root', dir, '--id', collectionId],
      dir,
    );
    expect(code).toBe(1);
    expect(envelope.diagnostics?.map((d) => d.code)).toEqual(['collection.delete_blocked_by_page']);
  });
});

describe('受控 v2 夹具 · ⑪⑫ content hide / restore（原业务断言逐条保留）', () => {
  it('happy：页面撤下置 withdrawn=true、文件保留；取回翻回 false', async () => {
    const dir = await controlled('algo-hide-restore', 'minimal', true);
    await addPage(
      dir,
      ABSENT_ID,
      [
        `id: ${ABSENT_ID}`,
        'kind: custom',
        'parentId: null',
        'title: 临时页',
        'intro: {}',
        'modules: []',
        'inNavigation: false',
        'order: 9',
        'withdrawn: false',
      ].join('\n'),
    );

    const hidden = await run(
      ['content', 'hide', '--root', dir, '--type', 'page', '--id', ABSENT_ID],
      dir,
    );
    expect(hidden.code).toBe(0);
    expect(hidden.envelope.value?.['status']).toBe('hidden');
    const hiddenFront = readFrontMatter(
      readFileSync(join(dir, 'content', 'pages', `${ABSENT_ID}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(hiddenFront['withdrawn']).toBe(true);

    const restored = await run(
      ['content', 'restore', '--root', dir, '--type', 'page', '--id', ABSENT_ID],
      dir,
    );
    expect(restored.code).toBe(0);
    expect(restored.envelope.value?.['status']).toBe('normal');
    const restoredFront = readFrontMatter(
      readFileSync(join(dir, 'content', 'pages', `${ABSENT_ID}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(restoredFront['withdrawn']).toBe(false);
  });

  it('happy：作品撤下置 withdrawn=true、文件保留、目录卡转 withdrawn；取回翻回 false', async () => {
    const dir = await controlled('algo-hide-work-happy', 'minimal', true);

    const hidden = await run(
      ['content', 'hide', '--root', dir, '--type', 'work', '--id', WORK_ID],
      dir,
    );
    expect(hidden.code).toBe(0);
    expect(hidden.envelope.value).toEqual({ id: WORK_ID, type: 'work', status: 'hidden' });
    const hiddenFront = readFrontMatter(
      readFileSync(join(dir, 'content', 'works', `${WORK_ID}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(hiddenFront['withdrawn']).toBe(true);
    expect(existsSync(join(dir, 'content', 'works', `${WORK_ID}.md`))).toBe(true);

    const listed = await run(['content', 'list', '--root', dir, '--type', 'work'], dir);
    expect(listed.code).toBe(0);
    const items = listed.envelope.value?.['items'] as { id: string; status: string }[];
    expect(items.find((item) => item.id === WORK_ID)?.status).toBe('withdrawn');

    const restored = await run(
      ['content', 'restore', '--root', dir, '--type', 'work', '--id', WORK_ID],
      dir,
    );
    expect(restored.code).toBe(0);
    expect(restored.envelope.value).toEqual({ id: WORK_ID, type: 'work', status: 'normal' });
    const restoredFront = readFrontMatter(
      readFileSync(join(dir, 'content', 'works', `${WORK_ID}.md`), 'utf8'),
    ) as Record<string, unknown>;
    expect(restoredFront['withdrawn']).toBe(false);
  }, 30_000);

  it('happy：合集撤下翻 collections.json 条目的 withdrawn；取回翻回 false', async () => {
    const dir = await controlled('algo-hide-collection-happy', 'minimal', true);
    const created = await run(['content', 'collection', 'create', '--root', dir], dir);
    expect(created.code).toBe(0);
    const collectionId = String(created.envelope.value?.['id']);

    const hidden = await run(
      ['content', 'hide', '--root', dir, '--type', 'collection', '--id', collectionId],
      dir,
    );
    expect(hidden.code).toBe(0);
    expect(hidden.envelope.value).toEqual({
      id: collectionId,
      type: 'collection',
      status: 'hidden',
    });
    let entries = JSON.parse(readFileSync(join(dir, 'content', 'collections.json'), 'utf8')) as {
      id: string;
      withdrawn?: boolean;
    }[];
    expect(entries.find((entry) => entry.id === collectionId)?.withdrawn).toBe(true);

    const restored = await run(
      ['content', 'restore', '--root', dir, '--type', 'collection', '--id', collectionId],
      dir,
    );
    expect(restored.code).toBe(0);
    expect(restored.envelope.value).toEqual({
      id: collectionId,
      type: 'collection',
      status: 'normal',
    });
    entries = JSON.parse(readFileSync(join(dir, 'content', 'collections.json'), 'utf8')) as {
      id: string;
      withdrawn?: boolean;
    }[];
    expect(entries.find((entry) => entry.id === collectionId)?.withdrawn).toBe(false);
  }, 30_000);

  it('参数错：work / collection 的 id 不存在 → precondition not-found 退出码 2', async () => {
    const dir = await controlled('algo-hide-work-ghost', 'minimal', true);
    const ghostWork = await run(
      ['content', 'hide', '--root', dir, '--type', 'work', '--id', ABSENT_ID],
      dir,
    );
    expect(ghostWork.code).toBe(2);
    expect(ghostWork.envelope.precondition?.reason).toBe('not-found');
    expect(ghostWork.envelope.precondition?.['path']).toBe(`content/works/${ABSENT_ID}.md`);

    const ghostCollection = await run(
      ['content', 'restore', '--root', dir, '--type', 'collection', '--id', ABSENT_ID],
      dir,
    );
    expect(ghostCollection.code).toBe(2);
    expect(ghostCollection.envelope.precondition?.reason).toBe('not-found');
  });
});

// ───────────────────────── 迁移自 link-set.test.ts 的 11 例 ─────────────────────────

describe('受控 v2 夹具 · ⑦ link set --work（原业务断言逐条保留）', () => {
  it('happy：从原合集移出、挪入目标合集，value 给 before/after 对照', async () => {
    const dir = await controlled('algo-link-work', 'typical', true);
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--work', W1, '--collection', C_CHILD],
      dir,
    );
    expect(code).toBe(0);
    expect(envelope.value?.['before']).toEqual({ collectionIds: [C_ROOT] });
    expect(envelope.value?.['after']).toEqual({ collectionIds: [C_CHILD] });

    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as { id: string; workIds: string[] }[];
    const root = collections.find((entry) => entry.id === C_ROOT);
    const child = collections.find((entry) => entry.id === C_CHILD);
    expect(root?.workIds).not.toContain(W1);
    expect(child?.workIds).toContain(W1);
  });
});

describe('受控 v2 夹具 · ⑧ link set --collection（原业务断言逐条保留）', () => {
  it('happy：省略 --parent = 提到最外层（parentId: null）', async () => {
    const dir = await controlled('algo-link-collection-root', 'typical', true);
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--collection', C_CHILD],
      dir,
    );
    expect(code).toBe(0);
    expect(envelope.value?.['before']).toEqual({ collectionId: C_CHILD, parentId: C_ROOT });
    expect(envelope.value?.['after']).toEqual({ collectionId: C_CHILD, parentId: null });

    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as { id: string; parentId: string | null }[];
    expect(collections.find((entry) => entry.id === C_CHILD)?.parentId).toBeNull();
  });

  it('happy：--parent 换回父合集', async () => {
    const dir = await controlled('algo-link-collection-parent', 'typical', true);
    const { code } = await run(
      ['link', 'set', '--root', dir, '--collection', C_CHILD, '--parent', C_ROOT],
      dir,
    );
    expect(code).toBe(0);
  });

  it('成环拒绝：把父挪到自己子合集名下 → parent-cycle 退出码 2', async () => {
    const dir = await controlled('algo-link-collection-cycle', 'typical', true);
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--collection', C_ROOT, '--parent', C_CHILD],
      dir,
    );
    expect(code).toBe(2);
    expect(envelope.precondition?.reason).toBe('parent-cycle');
  });

  it('参数错：--parent 不存在 → invalid-parent；形状非法 → usage', async () => {
    const dir = await controlled('algo-link-collection-bad', 'typical', true);
    const ghost = await run(
      [
        'link',
        'set',
        '--root',
        dir,
        '--collection',
        C_CHILD,
        '--parent',
        '01JD8Q2W3X4Y5Z6A7B8C9DZZZZ',
      ],
      dir,
    );
    expect(ghost.code).toBe(2);
    expect(ghost.envelope.precondition?.reason).toBe('invalid-parent');

    const malformed = await run(
      ['link', 'set', '--root', dir, '--collection', C_CHILD, '--parent', 'nope'],
      dir,
    );
    expect(malformed.code).toBe(2);
    expect(malformed.envelope.errorKind).toBe('usage');
  });
});

describe('受控 v2 夹具 · ⑨ link set --nav（原业务断言逐条保留 + v2 导航落盘）', () => {
  it('happy：空槽插入，导航数组顺序即槽位（v2 写径保留 schemaVersion=2）', async () => {
    const dir = await controlled('algo-link-nav', 'minimal', true);
    await addSparePage(dir, NEW_PAGE);
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--nav', '--page', NEW_PAGE, '--slot', '2'],
      dir,
    );
    expect(code).toBe(0);
    expect(envelope.value?.['before']).toEqual({ pageIds: [MIN_HOME] });
    expect(envelope.value?.['after']).toEqual({ pageIds: [MIN_HOME, NEW_PAGE] });

    const project = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as {
      schemaVersion: number;
      navigation: { pageId: string }[];
    };
    expect(project.navigation.map((item) => item.pageId)).toEqual([MIN_HOME, NEW_PAGE]);
    expect(project.schemaVersion).toBe(2);
  });

  it('冲突拒绝：槽位已被占 / 该页已在导航 → nav-slot-occupied 退出码 2', async () => {
    const dir = await controlled('algo-link-nav-conflict', 'minimal', true);
    await addSparePage(dir, NEW_PAGE);
    const occupied = await run(
      ['link', 'set', '--root', dir, '--nav', '--page', NEW_PAGE, '--slot', '1'],
      dir,
    );
    expect(occupied.code).toBe(2);
    expect(occupied.envelope.precondition?.reason).toBe('nav-slot-occupied');

    const alreadyIn = await run(
      ['link', 'set', '--root', dir, '--nav', '--page', MIN_HOME, '--slot', '2'],
      dir,
    );
    expect(alreadyIn.code).toBe(2);
    expect(alreadyIn.envelope.precondition?.reason).toBe('nav-slot-occupied');
  });

  it('参数错：槽位越界 → usage；缺 --slot → usage；页面不存在 → not-found', async () => {
    const dir = await controlled('algo-link-nav-bad', 'minimal', true);
    await addSparePage(dir, NEW_PAGE);
    const outOfRange = await run(
      ['link', 'set', '--root', dir, '--nav', '--page', NEW_PAGE, '--slot', '3'],
      dir,
    );
    expect(outOfRange.code).toBe(2);
    expect(outOfRange.envelope.usage?.arg).toBe('--slot');

    const missingSlot = await run(['link', 'set', '--root', dir, '--nav', '--page', NEW_PAGE], dir);
    expect(missingSlot.code).toBe(2);
    expect(missingSlot.envelope.usage?.arg).toBe('--slot');

    const ghostPage = await run(
      ['link', 'set', '--root', dir, '--nav', '--page', ABSENT_PAGE, '--slot', '1'],
      dir,
    );
    expect(ghostPage.code).toBe(2);
    expect(ghostPage.envelope.precondition?.reason).toBe('not-found');
  });
});

describe('受控 v2 夹具 · ⑩ link set --page（v2 块站点拒绝旧 modules 写入口）', () => {
  it('v2 站点调用 link set --page 统一返回 usage --page，页面文件保持不变', async () => {
    const dir = await controlled('algo-link-page-v2-reject', 'typical', true);
    const modulesFile = join(dir, '..', 'algo-link-page-modules.json');
    await writeFile(
      modulesFile,
      JSON.stringify([
        { source: { mode: 'fixed', workIds: [W1] } },
        { source: { mode: 'follow', collectionId: C_CHILD, includeDescendants: false } },
      ]),
      'utf8',
    );
    const beforeBytes = await readFile(join(dir, 'content', 'pages', `${P_HOME}.md`));
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--page', P_HOME, '--modules', modulesFile],
      dir,
    );
    expect(code).toBe(2);
    expect(envelope.errorKind).toBe('usage');
    expect(envelope.usage?.arg).toBe('--page');
    expect(
      (await readFile(join(dir, 'content', 'pages', `${P_HOME}.md`))).equals(beforeBytes),
    ).toBe(true);
  });
});

// ───────────────────────── 受控层自身证据 ─────────────────────────

describe('动态真实读盘：同一受控 root 的连续操作可见上次写入', () => {
  it('连续两次 collection create：第二条能看到第一条（collections 长度 2；v2 list 走专用读取层）', async () => {
    const dir = await controlled('algo-dynamic-read', 'minimal', true);
    resetLoaderCallsFor(dir);
    const first = await run(['content', 'collection', 'create', '--root', dir], dir);
    expect(first.code).toBe(0);
    const second = await run(['content', 'collection', 'create', '--root', dir], dir);
    expect(second.code).toBe(0);
    const collections = JSON.parse(
      readFileSync(join(dir, 'content', 'collections.json'), 'utf8'),
    ) as unknown[];
    expect(collections).toHaveLength(2);
    // `collection create` 锁内不调 loader（直接 readRawCollections），故本用例用
    // `content list` 验证动态读取：两次 list 之间夹一次 hide，第二次看到 withdrawn。
    const listedBefore = await run(['content', 'list', '--root', dir, '--type', 'work'], dir);
    expect(listedBefore.code).toBe(0);
    const hidden = await run(
      ['content', 'hide', '--root', dir, '--type', 'work', '--id', WORK_ID],
      dir,
    );
    expect(hidden.code).toBe(0);
    const listedAfter = await run(['content', 'list', '--root', dir, '--type', 'work'], dir);
    const items = listedAfter.envelope.value?.['items'] as { id: string; status: string }[];
    expect(items.find((item) => item.id === WORK_ID)?.status).toBe('withdrawn');
    // W16 F1-02 起合法 v2 的 `content list` 走专用 v2 读取层（`loadBlockContentTolerant`），
    // 不再经过 v1 的 loader 版本适配替身；「新鲜读盘、非缓存」由第二次 list 能看到
    // hide 之后的 withdrawn 证明。
    expect(loaderCallsFor(dir)).toBe(0);
  });
});

describe('对照锚：同一四类替身之下真实新门仍在（v1 盘面照样拒写，门先于 loader）', () => {
  it('纯 v1 夹具 → content work create 仍 precondition/invalid-state path project.json，loader 零调用、盘面零变化', async () => {
    // 准备阶段只做本地直写夹具，不经任何 CLI 写动作：v1 盘面上 CLI 写动作本身
    // 就会先被真实新门拒绝，不能拿来准备。直写一条真实合集后，`--collection`
    // 与 `--assets` 在业务层面都是合法值，故下面 code=2 只能由锁内首步的新门产生。
    const dir = await controlled('algo-v1-anchor-content', 'minimal', false);
    const collectionsFile = join(dir, 'content', 'collections.json');
    await writeTextAtomic(
      collectionsFile,
      canonicalJson([{ id: C_ROOT, parentId: null, name: '未命名合集', order: 0, workIds: [] }]),
    );
    resetLoaderCallsFor(dir);
    const beforeProject = await readFile(join(dir, 'project.json'));
    const beforeCollections = await readFile(collectionsFile);
    const beforeWorks = await readdir(join(dir, 'content', 'works'));
    const beforeTrash = existsSync(join(dir, '.trash'));
    const { code, envelope } = await run(
      ['content', 'work', 'create', '--root', dir, '--collection', C_ROOT, '--assets', ASSET_ID],
      dir,
    );
    expect(code).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.errorKind).toBe('precondition');
    expect(envelope.precondition).toEqual({ reason: 'invalid-state', path: 'project.json' });
    expect(envelope.value).toBeUndefined();
    expect(envelope.diagnostics).toEqual([]);
    // 门在 `withWriteLock` 回调首个业务步骤，早于 `loadLayers`：版本适配替身零调用。
    expect(loaderCallsFor(dir)).toBe(0);
    expect((await readFile(join(dir, 'project.json'))).equals(beforeProject)).toBe(true);
    expect((await readFile(collectionsFile)).equals(beforeCollections)).toBe(true);
    expect(await readdir(join(dir, 'content', 'works'))).toEqual(beforeWorks);
    expect(existsSync(join(dir, '.trash'))).toBe(beforeTrash);
  });

  it('纯 v1 夹具 → link set --work 仍 precondition/invalid-state path project.json，loader 零调用', async () => {
    const dir = await controlled('algo-v1-anchor-link', 'typical', false);
    resetLoaderCallsFor(dir);
    const before = await readFile(join(dir, 'content', 'collections.json'));
    const { code, envelope } = await run(
      ['link', 'set', '--root', dir, '--work', W1, '--collection', C_CHILD],
      dir,
    );
    expect(code).toBe(2);
    expect(envelope.errorKind).toBe('precondition');
    expect(envelope.precondition).toEqual({ reason: 'invalid-state', path: 'project.json' });
    expect(loaderCallsFor(dir)).toBe(0);
    expect((await readFile(join(dir, 'content', 'collections.json'))).equals(before)).toBe(true);
  });

  it('合法 v2 盘面经真实新门：project.json 为 v2 时 `readProjectDocument` 返回 kind=v2（门真实放行的直接依据）', async () => {
    const dir = await controlled('algo-v2-document-anchor', 'minimal', true);
    const document = await readProjectDocument(dir);
    expect(document.ok).toBe(true);
    if (document.ok) {
      expect(document.value.kind).toBe('v2');
    }
  });
});
