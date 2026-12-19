import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { StudioService } from '../../../../apps/studio/src/server/state.js';
import { EventHub, TaskRunner } from '../../../../apps/studio/src/server/tasks.js';
import { ProjectV2Schema, type ProjectV2 } from '../../../../packages/core-schema/src/index.js';

const SHA_FAMILY = 'a'.repeat(64);
const ID_PAGE = '01ARZ3NDEKTSV4RRFFQ69G5P01';

const tempDirs: string[] = [];

async function makeTempV2Project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'psb-theme-patch-'));
  tempDirs.push(root);

  const project: ProjectV2 = {
    schemaVersion: 2,
    site: {
      name: 'Theme Test Site',
      author: 'Lin',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN'],
      styleFamily: { id: 'folio-paper', version: '1.0.0', digest: SHA_FAMILY },
      favicon: null,
      footer: { 'zh-CN': '© Lin' },
      basePath: '',
      theme: {
        palette: 'darkroom',
        buttonKit: 'minimal-rail',
      },
    },
    settings: { params: { enabled: true } },
    navigation: [{ pageId: ID_PAGE, label: { 'zh-CN': '首页' }, order: 0 }],
    addresses: { 'zh-CN': { [ID_PAGE]: 'index' } },
  };

  await mkdir(join(root, 'content', 'works'), { recursive: true });
  await mkdir(join(root, 'content', 'pages'), { recursive: true });
  await writeFile(join(root, 'project.json'), JSON.stringify(project, null, 2), 'utf8');
  await writeFile(
    join(root, 'content', 'assets.json'),
    JSON.stringify({ schemaVersion: 1, assets: [] }, null, 2),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'collections.json'),
    JSON.stringify({ schemaVersion: 1, collections: [] }, null, 2),
    'utf8',
  );
  await writeFile(
    join(root, 'content', 'pages', `${ID_PAGE}.md`),
    [
      '---',
      `id: ${ID_PAGE}`,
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

  return root;
}

function createService(): StudioService {
  const hub = new EventHub();
  const runner = new TaskRunner(hub);
  let seq = 0;
  return new StudioService({
    appVersion: '0.1.0-test',
    now: () => new Date('2026-12-08T00:00:00.000Z'),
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

describe('StudioService applyProjectPatch 的 site.theme 保存与只读字段守卫', () => {
  it('浅合并 site.theme 单字段更新，不抹除同级既有 theme 字段', async () => {
    const root = await makeTempV2Project();
    const service = createService();
    const opened = await service.open(root);
    expect(opened.ok).toBe(true);

    // 仅更新 palette -> buttonKit 必须保留
    const saved = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { theme: { palette: 'paper', scalePreset: 'display' } } },
    });
    expect(saved.ok).toBe(true);

    const raw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown;
    const parsed = ProjectV2Schema.parse(raw);
    expect(parsed.site.theme).toEqual({
      palette: 'paper',
      buttonKit: 'minimal-rail',
      scalePreset: 'display',
    });

    // 非法枚举仍按 schema 失败拒绝且不写盘
    const bad = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: { site: { theme: { palette: 'neon-invalid' } } },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errorKind).toBe('schema');
    }
  });

  it('严格守卫 readonlyKeys（styleFamily / favicon）不被修改，并放行受校验的 sourceLocale / locales / footer', async () => {
    const root = await makeTempV2Project();
    const service = createService();
    expect((await service.open(root)).ok).toBe(true);

    const readonlyCases: Array<Record<string, unknown>> = [
      { styleFamily: { id: 'other', version: '1.0.0', digest: SHA_FAMILY } },
      { favicon: 'assets/fav.png' },
    ];

    for (const sitePatch of readonlyCases) {
      const res = await service.save({
        kind: 'project',
        id: 'project.json',
        patch: { site: { ...sitePatch, theme: { palette: 'cinema' } } },
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errorKind).toBe('precondition');
      }
    }

    // 失败写入未改动磁盘
    const untouched = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')),
    );
    expect(untouched.site.theme).toEqual({ palette: 'darkroom', buttonKit: 'minimal-rail' });
    expect(untouched.site.locales).toEqual(['zh-CN']);

    // R2-B：sourceLocale / locales / footer 已开放受校验写入
    const writable = await service.save({
      kind: 'project',
      id: 'project.json',
      patch: {
        site: {
          sourceLocale: 'en',
          locales: ['zh-CN', 'en'],
          footer: { 'zh-CN': '© 林', en: '© Lin' },
        },
      },
    });
    expect(writable.ok).toBe(true);
    const updated = ProjectV2Schema.parse(
      JSON.parse(await readFile(join(root, 'project.json'), 'utf8')),
    );
    expect(updated.site.sourceLocale).toBe('en');
    expect(updated.site.locales).toEqual(['zh-CN', 'en']);
    expect(updated.site.footer).toEqual({ 'zh-CN': '© 林', en: '© Lin' });
    expect(updated.addresses['en']?.[ID_PAGE]).toBe('index');
  });
});
