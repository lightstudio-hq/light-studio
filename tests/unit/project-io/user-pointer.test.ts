/**
 * 用户级活跃站点指针与已知站点历史测试（Track 1B / ADR-0108 / D-309）。
 *
 * 全程使用 `PSB_USER_POINTER_DIR` 隔离临时目录，绝不触碰宿主机真实用户 AppData，
 * 并严格验证站点目录与站点 `.git` 内零文件落盘。
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ACTIVE_PROJECT_FILE_NAME,
  DESKTOP_USER_DATA_ENV,
  KNOWN_SITES_FILE_NAME,
  USER_POINTER_DIR_ENV,
  USER_POINTER_DIR_NAME,
  activeSitePointerPath,
  knownSitesFilePath,
  readActiveSitePointer,
  readKnownSites,
  resolveUserPointerDir,
  upsertKnownSite,
  writeActiveSitePointer,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const createdDirs: string[] = [];
const savedEnv = {
  pointer: process.env[USER_POINTER_DIR_ENV],
  desktop: process.env[DESKTOP_USER_DATA_ENV],
};

async function collectTreeSnapshot(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(`dir:${entry.name}`);
      for (const child of await collectTreeSnapshot(full)) {
        out.push(`${entry.name}/${child}`);
      }
    } else {
      const info = await stat(full);
      out.push(`file:${entry.name}:${String(info.size)}`);
    }
  }
  return out.sort();
}

afterEach(async () => {
  if (savedEnv.pointer === undefined) {
    delete process.env[USER_POINTER_DIR_ENV];
  } else {
    process.env[USER_POINTER_DIR_ENV] = savedEnv.pointer;
  }
  if (savedEnv.desktop === undefined) {
    delete process.env[DESKTOP_USER_DATA_ENV];
  } else {
    process.env[DESKTOP_USER_DATA_ENV] = savedEnv.desktop;
  }
  for (const dir of createdDirs.splice(0)) {
    await removeTempDir(dir);
  }
});

describe('用户级指针目录解析与环境变量隔离', () => {
  it('按优先级解析 PSB_USER_POINTER_DIR > PSB_DESKTOP_USER_DATA > 跨平台用户配置目录', () => {
    expect(
      resolveUserPointerDir(
        {
          [USER_POINTER_DIR_ENV]: 'C:\\tmp\\explicit-pointer',
          [DESKTOP_USER_DATA_ENV]: 'C:\\tmp\\desktop-data',
          APPDATA: 'C:\\Users\\demo\\AppData\\Roaming',
        },
        'win32',
        'C:\\Users\\demo',
      ),
    ).toBe(resolve('C:\\tmp\\explicit-pointer'));

    expect(
      resolveUserPointerDir(
        {
          [USER_POINTER_DIR_ENV]: '   ',
          [DESKTOP_USER_DATA_ENV]: '/tmp/desktop-user-data',
          XDG_CONFIG_HOME: '/home/demo/.xdg',
        },
        'linux',
        '/home/demo',
      ),
    ).toBe(resolve('/tmp/desktop-user-data'));

    expect(resolveUserPointerDir({ APPDATA: 'D:\\Roaming' }, 'win32', 'C:\\Users\\demo')).toBe(
      join('D:\\Roaming', USER_POINTER_DIR_NAME),
    );

    expect(resolveUserPointerDir({}, 'darwin', '/Users/demo')).toBe(
      join('/Users/demo', 'Library', 'Application Support', USER_POINTER_DIR_NAME),
    );

    expect(resolveUserPointerDir({ XDG_CONFIG_HOME: '/var/xdg' }, 'linux', '/home/demo')).toBe(
      join('/var/xdg', USER_POINTER_DIR_NAME),
    );

    expect(resolveUserPointerDir({}, 'linux', '/home/demo')).toBe(
      join('/home/demo', '.config', USER_POINTER_DIR_NAME),
    );
  });

  it('通过 process.env.PSB_USER_POINTER_DIR 隔离读写路径且绝不写入站点目录', async () => {
    const pointerDir = await makeTempDir('user-pointer-env', createdDirs);
    const siteRoot = await makeTempDir('user-pointer-site', createdDirs);
    await writeSampleProject(siteRoot);
    await mkdir(join(siteRoot, '.git'), { recursive: true });
    await writeFile(join(siteRoot, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');

    const beforeSiteTree = await collectTreeSnapshot(siteRoot);

    process.env[USER_POINTER_DIR_ENV] = pointerDir;
    delete process.env[DESKTOP_USER_DATA_ENV];

    expect(activeSitePointerPath()).toBe(join(pointerDir, ACTIVE_PROJECT_FILE_NAME));
    expect(knownSitesFilePath()).toBe(join(pointerDir, KNOWN_SITES_FILE_NAME));

    const written = await writeActiveSitePointer(
      {
        root: siteRoot,
        siteName: '林小满摄影',
        updatedBy: 'studio',
        pid: process.pid,
      },
      { now: () => new Date('2026-12-18T08:00:00.000Z') },
    );

    expect(written).toEqual({
      version: 1,
      root: resolve(siteRoot),
      siteName: '林小满摄影',
      updatedAt: '2026-12-18T08:00:00.000Z',
      updatedBy: 'studio',
      pid: process.pid,
    });

    await upsertKnownSite(
      {
        root: siteRoot,
        siteName: '林小满摄影',
        schemaVersion: 2,
      },
      { now: () => new Date('2026-12-18T08:00:01.000Z') },
    );

    expect(existsSync(join(pointerDir, ACTIVE_PROJECT_FILE_NAME))).toBe(true);
    expect(existsSync(join(pointerDir, KNOWN_SITES_FILE_NAME))).toBe(true);

    const afterSiteTree = await collectTreeSnapshot(siteRoot);
    expect(afterSiteTree).toEqual(beforeSiteTree);
  });

  it('支持 PSB_DESKTOP_USER_DATA 隔离且不写真实 AppData', async () => {
    const desktopDir = await makeTempDir('user-pointer-desktop', createdDirs);
    const siteRoot = await makeTempDir('user-pointer-site-b', createdDirs);
    delete process.env[USER_POINTER_DIR_ENV];
    process.env[DESKTOP_USER_DATA_ENV] = desktopDir;

    await writeActiveSitePointer({ root: siteRoot, updatedBy: 'cli' });
    const readBack = await readActiveSitePointer();
    expect(readBack?.root).toBe(resolve(siteRoot));
    expect(readBack?.updatedBy).toBe('cli');
    expect(existsSync(join(desktopDir, ACTIVE_PROJECT_FILE_NAME))).toBe(true);
  });
});

describe('active-project.json 与 known-sites.json 读写语义', () => {
  it('缺失或损坏的 active-project.json 安全返回 null，带 BOM 的有效 JSON 正常读取', async () => {
    const pointerDir = await makeTempDir('pointer-corrupt', createdDirs);
    const opts = { env: { [USER_POINTER_DIR_ENV]: pointerDir } };

    expect(await readActiveSitePointer(opts)).toBeNull();

    await writeFile(activeSitePointerPath(opts), '{bad-json', 'utf8');
    expect(await readActiveSitePointer(opts)).toBeNull();

    await writeFile(
      activeSitePointerPath(opts),
      JSON.stringify({ version: 2, root: '/some/site', updatedAt: '2026-12-18T00:00:00Z' }),
      'utf8',
    );
    expect(await readActiveSitePointer(opts)).toBeNull();

    const targetSite = await makeTempDir('pointer-bom-site', createdDirs);
    await writeFile(
      activeSitePointerPath(opts),
      `\uFEFF${JSON.stringify({
        version: 1,
        root: targetSite,
        siteName: 'BOM 站',
        updatedAt: '2026-12-18T09:00:00.000Z',
        updatedBy: 'mcp',
        pid: 12345,
      })}`,
      'utf8',
    );
    expect(await readActiveSitePointer(opts)).toEqual({
      version: 1,
      root: resolve(targetSite),
      siteName: 'BOM 站',
      updatedAt: '2026-12-18T09:00:00.000Z',
      updatedBy: 'mcp',
      pid: 12345,
    });
  });

  it('upsertKnownSite 去重、按时间倒序排列、保留 50 条上限并容错读取损坏文件', async () => {
    const pointerDir = await makeTempDir('known-sites', createdDirs);
    const env = { [USER_POINTER_DIR_ENV]: pointerDir };

    const empty = await readKnownSites({
      env,
      now: () => new Date('2026-12-18T01:00:00.000Z'),
    });
    expect(empty).toEqual({
      version: 1,
      sites: [],
      updatedAt: '2026-12-18T01:00:00.000Z',
    });

    await writeFile(knownSitesFilePath({ env }), 'corrupt!', 'utf8');
    expect((await readKnownSites({ env })).sites).toEqual([]);

    const siteA = join(pointerDir, 'sites', 'site-a');
    const siteB = join(pointerDir, 'sites', 'site-b');

    await upsertKnownSite(
      { root: siteA, siteName: '旧名 A', schemaVersion: 1 },
      { env, platform: 'win32', now: () => new Date('2026-12-18T01:00:00.000Z') },
    );
    await upsertKnownSite(
      { root: siteB, siteName: '站点 B', schemaVersion: 2 },
      { env, platform: 'win32', now: () => new Date('2026-12-18T02:00:00.000Z') },
    );
    // 同路径带尾斜杠与大小写差异（win32）应去重并更新名称与时间
    const updatedStore = await upsertKnownSite(
      { root: `${siteA.toUpperCase()}\\`, siteName: '新名 A', schemaVersion: 2 },
      { env, platform: 'win32', now: () => new Date('2026-12-18T03:00:00.000Z') },
    );

    expect(updatedStore.sites).toHaveLength(2);
    expect(updatedStore.sites[0]!.siteName).toBe('新名 A');
    expect(updatedStore.sites[0]!.schemaVersion).toBe(2);
    expect(updatedStore.sites[1]!.siteName).toBe('站点 B');

    // 验证最多保留 50 条记录
    for (let index = 0; index < 55; index += 1) {
      const iso = new Date(Date.UTC(2026, 11, 18, 4, 0, index)).toISOString();
      await upsertKnownSite(
        {
          root: join(pointerDir, 'sites', `bulk-${String(index)}`),
          siteName: `Bulk ${String(index)}`,
        },
        { env, now: () => new Date(iso) },
      );
    }
    const capped = await readKnownSites({ env });
    expect(capped.sites).toHaveLength(50);
    expect(capped.sites[0]!.siteName).toBe('Bulk 54');

    const rawDisk = JSON.parse(await readFile(knownSitesFilePath({ env }), 'utf8')) as {
      version: number;
      sites: unknown[];
    };
    expect(rawDisk.version).toBe(1);
    expect(rawDisk.sites).toHaveLength(50);
  });
});
