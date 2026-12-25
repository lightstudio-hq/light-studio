import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { readLibrary } from '../../../../apps/studio/src/server/content.js';
import { StudioService } from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import {
  AssetSchema,
  CollectionSchema,
  PageV2Schema,
  ProjectV2Schema,
  WorkSchema,
  type Asset,
  type Collection,
  type ProjectV2,
} from '../../../../packages/core-schema/src/index.js';
import { readFrontMatter } from '../../../../packages/project-io/src/index.js';

const SHA_FAMILY = 'a'.repeat(64);
const SHA_ASSET = 'b'.repeat(64);
const ID_PAGE_HOME = '01ARZ3NDEKTSV4RRFFQ69G5P01';
const ID_WORK_SINGLE = '01ARZ3NDEKTSV4RRFFQ69G5W01';
const ID_WORK_SERIES = '01ARZ3NDEKTSV4RRFFQ69G5W02';
const ID_ASSET_1 = '01ARZ3NDEKTSV4RRFFQ69G5A01';
const ID_ASSET_2 = '01ARZ3NDEKTSV4RRFFQ69G5A02';
const ID_COL_1 = '01ARZ3NDEKTSV4RRFFQ69G5C01';

const tempDirs: string[] = [];

async function makeTempV2Project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-multilocale-'));
  tempDirs.push(root);

  const project: ProjectV2 = {
    schemaVersion: 2,
    site: {
      name: 'Multi Locale Studio',
      author: 'Lin',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN'],
      styleFamily: { id: 'folio-paper', version: '1.0.0', digest: SHA_FAMILY },
      favicon: null,
      footer: { 'zh-CN': '© 林' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [{ pageId: ID_PAGE_HOME, label: { 'zh-CN': '首页' }, order: 0 }],
    addresses: { 'zh-CN': { [ID_PAGE_HOME]: 'index', [ID_WORK_SINGLE]: 'ridge' } },
  };

  const assets: Asset[] = [
    {
      id: ID_ASSET_1,
      sha256: SHA_ASSET,
      bytes: 123456,
      mime: 'image/jpeg',
      width: 1600,
      height: 1000,
      title: '晨雾山脊',
      originalPath: 'assets/originals/a1.jpg',
      importedAt: '2026-12-19T00:00:00.000Z',
      text: { 'zh-CN': '山谷晨光' },
      exif: null,
      params: [],
    },
    {
      id: ID_ASSET_2,
      sha256: 'c'.repeat(64),
      bytes: 234567,
      mime: 'image/jpeg',
      width: 1200,
      height: 1600,
      title: '巷口灯影',
      originalPath: 'assets/originals/a2.jpg',
      importedAt: '2026-12-19T00:00:00.000Z',
      text: {},
      exif: null,
      params: [],
    },
  ];

  const collections: Collection[] = [
    {
      id: ID_COL_1,
      name: '山野系列',
      parentId: null,
      order: 0,
      workIds: [ID_WORK_SINGLE],
      withdrawn: false,
    },
  ];

  await mkdir(join(root, 'content', 'works'), { recursive: true });
  await mkdir(join(root, 'content', 'pages'), { recursive: true });
  await writeFile(join(root, 'project.json'), JSON.stringify(project, null, 2), 'utf8');
  await writeFile(join(root, 'content', 'assets.json'), JSON.stringify(assets, null, 2), 'utf8');
  await writeFile(
    join(root, 'content', 'collections.json'),
    JSON.stringify(collections, null, 2),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'pages', `${ID_PAGE_HOME}.md`),
    [
      '---',
      `id: ${ID_PAGE_HOME}`,
      'kind: home',
      'parentId: null',
      'title: 首页',
      'intro:',
      '  zh-CN: 导语',
      'inNavigation: true',
      'order: 0',
      'withdrawn: false',
      'layout:',
      '  mode: blocks',
      '  blocks: []',
      '  chrome:',
      '    navigation: auto',
      '    footer: auto',
      '---',
      '',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'works', `${ID_WORK_SINGLE}.md`),
    [
      '---',
      `id: ${ID_WORK_SINGLE}`,
      'kind: single',
      'title: 晨雾山脊',
      `assetId: ${ID_ASSET_1}`,
      'text:',
      '  zh-CN: 清晨光线',
      'customFields: []',
      'withdrawn: false',
      'createdAt: "2026-12-19T00:00:00.000Z"',
      '---',
      '正文内容',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'works', `${ID_WORK_SERIES}.md`),
    [
      '---',
      `id: ${ID_WORK_SERIES}`,
      'kind: series',
      'title: 山夜组照',
      `members: [${ID_ASSET_1}, ${ID_ASSET_2}]`,
      'coverAssetId: null',
      'sceneNotes:',
      `  ${ID_ASSET_1}: 第一帧清晨`,
      'text:',
      '  zh-CN: 整组介绍',
      'customFields: []',
      'withdrawn: false',
      'createdAt: "2026-12-19T00:00:00.000Z"',
      '---',
      '组照故事',
    ].join('\n'),
    'utf8',
  );

  return root;
}

function createService(): StudioService {
  const hub = new EventHub();
  const runner = new TaskRunner(hub);
  let seq = 0;
  return new StudioService({
    appVersion: '0.1.0-test',
    now: () => new Date('2026-12-19T00:00:00.000Z'),
    newId: () => `01ARZ3NDEKTSV4RRFFQ69G5T${String(seq++).padStart(2, '0')}`,
    onFilesWritten: () => {},
    runner,
    backgroundDerivation: false,
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('R2-B 服务端多语言写入：site.locales / sourceLocale / footer 与实体多语言标题', () => {
  it('新增语言自动初始化首页 index 地址，移除语言保留既有地址，拒绝非法配置', async () => {
    const root = await makeTempV2Project();
    const service = createService();
    expect((await service.open(root)).ok).toBe(true);

    // 1. 添加 en 与 ja
    const addRes = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { locales: ['zh-CN', 'en', 'ja'], sourceLocale: 'zh-CN' } },
    });
    expect(addRes.ok).toBe(true);
    let project = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')),
    );
    expect(project.site.locales).toEqual(['zh-CN', 'en', 'ja']);
    expect(project.addresses['en']?.[ID_PAGE_HOME]).toBe('index');
    expect(project.addresses['ja']?.[ID_PAGE_HOME]).toBe('index');

    // 写入 en 自定义页面地址，验证移除 en 时不破坏已存地址
    project = {
      ...project,
      addresses: {
        ...project.addresses,
        en: { ...project.addresses['en'], [ID_WORK_SINGLE]: 'morning-ridge' },
      },
    };
    await writeFile(join(root, 'project.json'), JSON.stringify(project, null, 2), 'utf8');

    // 2. 移除 en（非破坏保留 addresses.en）
    const removeRes = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { locales: ['zh-CN', 'ja'] } },
    });
    expect(removeRes.ok).toBe(true);
    const afterRemove = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')),
    );
    expect(afterRemove.site.locales).toEqual(['zh-CN', 'ja']);
    expect(afterRemove.addresses['en']?.[ID_WORK_SINGLE]).toBe('morning-ridge');

    // 3. 拒绝空数组、重复语言、以及 sourceLocale 不在 locales 中
    const emptyRes = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { locales: [] } },
    });
    expect(emptyRes.ok).toBe(false);

    const dupRes = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { locales: ['zh-CN', 'zh-CN'] } },
    });
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) {
      expect(dupRes.errorKind).toBe('precondition');
    }

    const missingSourceRes = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { locales: ['ja'], sourceLocale: 'zh-CN' } },
    });
    expect(missingSourceRes.ok).toBe(false);
    if (!missingSourceRes.ok) {
      expect(missingSourceRes.errorKind).toBe('precondition');
    }
  });

  it('持久化 asset / work / collection / page 多语言标题及组照 sceneNotesLocalized 并保持 sourceLocale 主字段同步', async () => {
    const root = await makeTempV2Project();
    const service = createService();
    expect((await service.open(root)).ok).toBe(true);

    // Asset titleLocalized 写入并同步主 title，同时验证 readLibrary 搜索命中多语言标题
    const assetSave = await service.save({
      kind: 'asset',
      id: ID_ASSET_1,
      patch: {
        titleLocalized: { 'zh-CN': '晨雾山脊新', en: 'Morning Ridge', ja: '   ' },
      },
    });
    expect(assetSave.ok).toBe(true);
    const savedAssets = (
      JSON.parse(await readFile(join(root, 'content', 'assets.json'), 'utf8')) as unknown[]
    ).map((entry) => AssetSchema.parse(entry));
    expect(savedAssets[0]?.title).toBe('晨雾山脊新');
    expect(savedAssets[0]?.titleLocalized).toEqual({ 'zh-CN': '晨雾山脊新', en: 'Morning Ridge' });

    const lib = await readLibrary(root, { q: 'morning ridge' });
    expect(lib.ok).toBe(true);
    if (lib.ok) {
      expect(lib.value.assets.map((a) => a.id)).toEqual([ID_ASSET_1]);
    }

    // Work titleLocalized + sceneNotesLocalized
    const workSave = await service.save({
      kind: 'work',
      id: ID_WORK_SERIES,
      patch: {
        titleLocalized: { 'zh-CN': '山夜组照新', en: 'Night Ridge Series' },
        sceneNotesLocalized: {
          [ID_ASSET_1]: { 'zh-CN': '第一帧晨曦', en: 'First frame at dawn' },
        },
      },
    });
    expect(workSave.ok).toBe(true);
    const savedWork = WorkSchema.parse(
      readFrontMatter(
        await readFile(join(root, 'content', 'works', `${ID_WORK_SERIES}.md`), 'utf8'),
      ),
    );
    expect(savedWork.title).toBe('山夜组照新');
    expect(savedWork.titleLocalized).toEqual({ 'zh-CN': '山夜组照新', en: 'Night Ridge Series' });
    if (savedWork.kind === 'series') {
      expect(savedWork.sceneNotes?.[ID_ASSET_1]).toBe('第一帧晨曦');
      expect(savedWork.sceneNotesLocalized?.[ID_ASSET_1]).toEqual({
        'zh-CN': '第一帧晨曦',
        en: 'First frame at dawn',
      });
    }

    // Collection nameLocalized
    const colSave = await service.save({
      kind: 'collection',
      id: ID_COL_1,
      patch: {
        nameLocalized: { 'zh-CN': '山野合集新', en: 'Wild Trails' },
      },
    });
    expect(colSave.ok).toBe(true);
    const savedCols = (
      JSON.parse(await readFile(join(root, 'content', 'collections.json'), 'utf8')) as unknown[]
    ).map((entry) => CollectionSchema.parse(entry));
    expect(savedCols[0]?.name).toBe('山野合集新');
    expect(savedCols[0]?.nameLocalized).toEqual({ 'zh-CN': '山野合集新', en: 'Wild Trails' });

    // Page titleLocalized
    const pageSave = await service.save({
      kind: 'page',
      id: ID_PAGE_HOME,
      patch: {
        titleLocalized: { 'zh-CN': '主页', en: 'Home' },
      },
    });
    expect(pageSave.ok).toBe(true);
    const savedPage = PageV2Schema.parse(
      readFrontMatter(await readFile(join(root, 'content', 'pages', `${ID_PAGE_HOME}.md`), 'utf8')),
    );
    expect(savedPage.title).toBe('主页');
    expect(savedPage.titleLocalized).toEqual({ 'zh-CN': '主页', en: 'Home' });

    // state() 投影透传多语言标题/名称
    const stateRes = await service.state();
    expect(stateRes.ok).toBe(true);
    if (stateRes.ok) {
      const sAsset = stateRes.value.assets.find((a) => a.id === ID_ASSET_1);
      const sWork = stateRes.value.works.find((w) => w.id === ID_WORK_SERIES);
      const sCol = stateRes.value.collections.find((c) => c.id === ID_COL_1);
      const sPage = stateRes.value.pages.find((p) => p.id === ID_PAGE_HOME);
      expect(sAsset?.titleLocalized).toEqual({ 'zh-CN': '晨雾山脊新', en: 'Morning Ridge' });
      expect(sWork?.titleLocalized).toEqual({ 'zh-CN': '山夜组照新', en: 'Night Ridge Series' });
      expect(sCol?.nameLocalized).toEqual({ 'zh-CN': '山野合集新', en: 'Wild Trails' });
      expect(sPage?.titleLocalized).toEqual({ 'zh-CN': '主页', en: 'Home' });
    }

    // 清空源语言单帧附注必须同步删除旧 sceneNotes（AUD-164）
    const clearSourceNote = await service.save({
      kind: 'work',
      id: ID_WORK_SERIES,
      patch: {
        sceneNotesLocalized: {
          [ID_ASSET_1]: { 'zh-CN': '   ', en: 'Morning Frame' },
        },
      },
    });
    expect(clearSourceNote.ok).toBe(true);
    const workAfterClear = readFrontMatter(
      await readFile(join(root, 'content', 'works', `${ID_WORK_SERIES}.md`), 'utf8'),
    ) as {
      sceneNotes?: Record<string, string>;
      sceneNotesLocalized?: Record<string, Record<string, string>>;
    };
    expect(workAfterClear.sceneNotes?.[ID_ASSET_1]).toBeUndefined();
    expect(workAfterClear.sceneNotesLocalized?.[ID_ASSET_1]).toEqual({ en: 'Morning Frame' });
  });
});
