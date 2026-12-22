/**
 * 单文件原子写（ARCHITECTURE.md §11.4、testing.md §7.1）。
 *
 * 契约点：
 * - `F-TX-01`：内容完整、LF 落盘、无 BOM、目录里不留 `*.tmp`；
 * - `F-TX-02`：rename 之前注入异常 → 目标保持旧内容且 `*.tmp` 被清理；
 * - `W-TX-04`：Windows 上目标被占用时要么原子成功、要么明确失败，不得出现
 *   「文件存在但内容为空」——所以实现是先写临时文件，rename 之前目标从不被打开写。
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import type * as FileSystem from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  errorMessage,
  renameWithRetry,
  writeTextAtomic,
} from '../../../packages/project-io/src/atomic.js';
import { makeTempDir, removeTempDir } from './helpers.js';

// 瞬时 EPERM/EBUSY/EACCES 注入：Windows 上杀毒/索引服务的瞬时句柄会把 `rename` 挡成
// 这三类错误码（ADR-0027 / D-137）。这里只拦 rename，其余 fs 操作委托真实实现。
const faults = vi.hoisted(() => ({
  renameFaultCode: 'EPERM',
  renameEpermRemaining: 0,
  renameCalls: 0,
}));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FileSystem>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      faults.renameCalls += 1;
      if (faults.renameEpermRemaining > 0) {
        faults.renameEpermRemaining -= 1;
        throw Object.assign(new Error(`injected transient ${faults.renameFaultCode}`), {
          code: faults.renameFaultCode,
        });
      }
      return actual.rename(...args);
    },
  };
});

const created: string[] = [];

afterEach(async () => {
  faults.renameFaultCode = 'EPERM';
  faults.renameEpermRemaining = 0;
  faults.renameCalls = 0;
  for (const dir of created.splice(0)) await removeTempDir(dir);
});

describe('writeTextAtomic', () => {
  it('目标不存在时创建文件，父目录缺失也能补上', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'content', 'deep', 'note.md');

    await writeTextAtomic(target, 'hello\n');

    expect(await readFile(target, 'utf8')).toBe('hello\n');
  });

  it('覆盖已有文件：整文件替换，旧内容不残留', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    await writeFile(target, 'old and much longer content\n', 'utf8');

    await writeTextAtomic(target, 'new\n');

    expect(await readFile(target, 'utf8')).toBe('new\n');
  });

  it('写出的字节与入参逐字节一致：无 BOM、不转换换行（F-TX-01）', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    const content = 'a\r\nb\r\n';

    await writeTextAtomic(target, content);

    const bytes = await readFile(target);
    expect([bytes[0], bytes[1], bytes[2]]).not.toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf8')).toBe(content);
  });

  it('成功后目录里只有目标文件，没有 *.tmp 残留（F-TX-01）', async () => {
    const root = await makeTempDir('atomic', created);
    await writeTextAtomic(join(root, 'note.md'), 'x\n');

    expect(await readdir(root)).toEqual(['note.md']);
  });

  it('rename 失败时：抛异常、目标保持旧内容、临时文件被清理（F-TX-02）', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    await writeFile(target, 'old\n', 'utf8');

    // 让 rename 必然失败：目标变成一个非空目录（rename 文件到目录在 Windows/POSIX 都失败）。
    const denied = join(root, 'denied');
    await mkdir(join(denied, 'occupied'), { recursive: true });

    await expect(writeTextAtomic(denied, 'new\n')).rejects.toThrow();

    // 「保护现场」：目标（这里是那个目录）没被破坏。
    expect(await readdir(denied)).toEqual(['occupied']);
    // 临时文件必须清掉，否则下次启动会误判为残留事务。
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    // 另一个目标完全没受影响。
    expect(await readFile(target, 'utf8')).toBe('old\n');
  });

  it('目标被读打开时也不会出现「文件存在但内容为空」（W-TX-04 的弱形式）', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    await writeTextAtomic(target, 'first\n');

    // 读句柄不关闭，模拟另一个进程正在读；写入要么成功要么失败，但不能变成空文件。
    const handle = await (await import('node:fs/promises')).open(target, 'r');
    try {
      await writeTextAtomic(target, 'second\n').catch(() => undefined);
    } finally {
      await handle.close();
    }

    const text = await readFile(target, 'utf8');
    expect(text === 'second\n' || text === 'first\n').toBe(true);
    expect(text).not.toBe('');
  });

  it('瞬时 EPERM（Windows 杀软/索引瞬时句柄）→ 有界重试后成功（旧实现直接失败）', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    await writeFile(target, 'old\n', 'utf8');

    // 第一次 rename 抛 EPERM（模拟瞬时句柄），之后委托真实 rename。
    faults.renameEpermRemaining = 1;

    await writeTextAtomic(target, 'new\n');

    expect(await readFile(target, 'utf8')).toBe('new\n');
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('持续 EPERM 超过重试上限 → 仍抛错、目标保旧、不留 .tmp（有界不掩盖真错误）', async () => {
    const root = await makeTempDir('atomic', created);
    const target = join(root, 'note.md');
    await writeFile(target, 'old\n', 'utf8');

    faults.renameEpermRemaining = 99;

    await expect(writeTextAtomic(target, 'new\n')).rejects.toThrow(/EPERM/);

    expect(await readFile(target, 'utf8')).toBe('old\n');
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('renameWithRetry', () => {
  it.each(['EPERM', 'EBUSY', 'EACCES'])('瞬时 %s 错误在上限内重试后成功', async (code) => {
    const root = await makeTempDir('rename-retry-transient', created);
    const from = join(root, 'from.txt');
    const to = join(root, 'to.txt');
    await writeFile(from, 'payload\n', 'utf8');

    faults.renameFaultCode = code;
    faults.renameEpermRemaining = 2;

    await renameWithRetry(from, to);

    expect(faults.renameCalls).toBe(3);
    expect(await readFile(to, 'utf8')).toBe('payload\n');
  });

  it.each(['EPERM', 'EBUSY'])('持续 %s 错误恰好尝试 5 次后原样抛出', async (code) => {
    const root = await makeTempDir('rename-retry-exhausted', created);
    const from = join(root, 'from.txt');
    const to = join(root, 'to.txt');
    await writeFile(from, 'payload\n', 'utf8');

    faults.renameFaultCode = code;
    faults.renameEpermRemaining = 99;

    await expect(renameWithRetry(from, to)).rejects.toMatchObject({ code });
    expect(faults.renameCalls).toBe(5);
    expect(await readFile(from, 'utf8')).toBe('payload\n');
  });

  it.each(['ENOSPC', 'ENOENT'])('非瞬态 %s 错误不重试，立即原样抛出', async (code) => {
    const root = await makeTempDir('rename-retry-fatal', created);
    const from = join(root, 'from.txt');
    const to = join(root, 'to.txt');
    await writeFile(from, 'payload\n', 'utf8');

    faults.renameFaultCode = code;
    faults.renameEpermRemaining = 99;

    await expect(renameWithRetry(from, to)).rejects.toMatchObject({ code });
    expect(faults.renameCalls).toBe(1);
    expect(await readFile(from, 'utf8')).toBe('payload\n');
  });
});

describe('errorMessage', () => {
  it('Error 取 message', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
  });

  it('非 Error 压成字符串', () => {
    expect(errorMessage('raw')).toBe('raw');
    expect(errorMessage(42)).toBe('42');
  });
});
