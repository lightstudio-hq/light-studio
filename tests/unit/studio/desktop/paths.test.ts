/**
 * 路径校验（D-148 / D-152 单测面）：isInside 的根内/根外/边界，resolveImportPaths
 * 的目录收敛（临时目录，不起任何进程）。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isInside, resolveImportPaths } from '../../../../apps/desktop/src/services.js';

describe('isInside（项目根内/外）', () => {
  const root = 'E:\\proj\\site';

  it('根内（含相等）为真', () => {
    expect(isInside(root, 'E:\\proj\\site')).toBe(true);
    expect(isInside(root, 'E:\\proj\\site\\assets\\a.png')).toBe(true);
    expect(isInside(root, 'E:/proj/site/assets/a.png')).toBe(true); // 正斜杠也认
  });

  it('根外 / 前缀相同但不是同一层 → 假', () => {
    expect(isInside(root, 'E:\\proj\\site-v2\\a.png')).toBe(false);
    expect(isInside(root, 'E:\\other\\a.png')).toBe(false);
    expect(isInside(root, 'C:\\proj\\site\\a.png')).toBe(false);
  });

  it('大小写不敏感（Windows 文件系统语义）', () => {
    expect(isInside(root, 'e:\\PROJ\\SITE\\a.png')).toBe(true);
  });

  it('POSIX 路径按层级与大小写严格判定', () => {
    expect(isInside('/tmp/site', '/tmp/site', 'darwin')).toBe(true);
    expect(isInside('/tmp/site', '/tmp/site/photos/a.png', 'darwin')).toBe(true);
    expect(isInside('/tmp/site', '/tmp/site-v2/a.png', 'darwin')).toBe(false);
    expect(isInside('/tmp/site', '/tmp/SITE/photos/a.png', 'darwin')).toBe(false);
    expect(isInside('/tmp/site', '/tmp/site/../outside/a.png', 'darwin')).toBe(false);
  });
});

describe('resolveImportPaths（拖拽路径 → 支持项目内外文件与多目录）', () => {
  let baseDir = '';
  let root = '';
  let photos = '';
  let other = '';
  let file = '';
  let externalDir = '';
  let externalFile = '';

  beforeAll(async () => {
    baseDir = await mkdtemp(join(tmpdir(), 'psb-desktop-paths-'));
    root = join(baseDir, 'project');
    photos = join(root, 'photos');
    other = join(root, 'other');
    file = join(photos, 'a.png');
    externalDir = join(baseDir, 'external-shoot');
    externalFile = join(externalDir, 'ext.jpg');
    await mkdir(photos, { recursive: true });
    await mkdir(other, { recursive: true });
    await mkdir(externalDir, { recursive: true });
    await writeFile(file, 'x');
    await writeFile(join(photos, 'b.png'), 'x');
    await writeFile(externalFile, 'x');
  });

  afterAll(async () => {
    if (baseDir.length > 0) {
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it('项目内的目录 → 原样返回并标记 hasDirectories', async () => {
    expect(await resolveImportPaths(root, [photos])).toEqual({
      ok: true,
      directory: photos,
      directories: [photos],
      explicitDirectories: [photos],
      looseFiles: [],
      files: [],
      hasDirectories: true,
    });
  });

  it('项目内的文件 → 取所在目录并保留文件列表', async () => {
    expect(await resolveImportPaths(root, [file])).toEqual({
      ok: true,
      directory: photos,
      directories: [photos],
      explicitDirectories: [],
      looseFiles: [file],
      files: [file],
      hasDirectories: false,
    });
  });

  it('项目根外的目录与文件 → 同样放行（与选择器口径一致）', async () => {
    expect(await resolveImportPaths(root, [externalDir])).toEqual({
      ok: true,
      directory: externalDir,
      directories: [externalDir],
      explicitDirectories: [externalDir],
      looseFiles: [],
      files: [],
      hasDirectories: true,
    });
    expect(await resolveImportPaths(root, [externalFile])).toEqual({
      ok: true,
      directory: externalDir,
      directories: [externalDir],
      explicitDirectories: [],
      looseFiles: [externalFile],
      files: [externalFile],
      hasDirectories: false,
    });
  });

  it('多目录或多文件混合拖入 → 去重合并；空列表返回 empty，不存在路径返回 not-found', async () => {
    const multi = await resolveImportPaths(root, [photos, other, externalFile, externalFile]);
    expect(multi).toEqual({
      ok: true,
      directory: photos,
      directories: [photos, other, externalDir],
      explicitDirectories: [photos, other],
      looseFiles: [externalFile],
      files: [externalFile],
      hasDirectories: true,
    });
    expect(await resolveImportPaths(root, [])).toEqual({ ok: false, reason: 'empty' });
    expect(await resolveImportPaths(root, ['', '   '])).toEqual({ ok: false, reason: 'empty' });
    expect(await resolveImportPaths(root, [join(root, 'missing.png')])).toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('同一目录里的多个文件 → 收敛到该目录并保留所有文件', async () => {
    const second = join(photos, 'b.png');
    expect(await resolveImportPaths(root, [file, second])).toEqual({
      ok: true,
      directory: photos,
      directories: [photos],
      explicitDirectories: [],
      looseFiles: [file, second],
      files: [file, second],
      hasDirectories: false,
    });
  });
});
