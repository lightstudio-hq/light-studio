/**
 * A-1 / ABG-06 回归测试：`.txn/session-write.lock` 通过同级 `.reclaim.lock`
 * 与就地原子替换回收陈旧/损坏子锁，确保：
 * 1. 绝不把 `session-write.lock` 移离原位（零 absent-file 并发双写空窗）；
 * 2. 竞态下已被替换为存活令牌时绝不误删、绝不覆盖；
 * 3. 已释放的存活锁绝不被墓碑复活；
 * 4. 孤儿 `.reclaim.lock` 可安全自愈，不永久锁死回收或释放路径。
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import type * as FileSystem from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  sessionWriteMutexPath,
  withSessionWriteMutex,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir } from './helpers.js';

const raceHook = vi.hoisted(() => ({
  onBeforeReclaimLockOpen: null as ((path: string) => Promise<void>) | null,
  movedMutexOutOfPlace: false,
}));

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FileSystem>();
  return {
    ...actual,
    open: (async (...args: Parameters<typeof actual.open>) => {
      const target = typeof args[0] === 'string' ? args[0] : '';
      if (target.endsWith('session-write.lock.reclaim.lock') && raceHook.onBeforeReclaimLockOpen) {
        const hook = raceHook.onBeforeReclaimLockOpen;
        raceHook.onBeforeReclaimLockOpen = null;
        await hook(target);
      }
      return actual.open(...args);
    }) as typeof actual.open,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      const src = typeof args[0] === 'string' ? args[0] : '';
      if (src.endsWith('session-write.lock')) {
        raceHook.movedMutexOutOfPlace = true;
      }
      return actual.rename(...args);
    },
  };
});

const created: string[] = [];

afterEach(async () => {
  raceHook.onBeforeReclaimLockOpen = null;
  raceHook.movedMutexOutOfPlace = false;
  for (const dir of created.splice(0)) {
    await removeTempDir(dir);
  }
});

describe('A-1 / ABG-06：session-write.lock 串行回收与零复活竞态防护', () => {
  it('回收陈旧令牌时若竞态替换为存活令牌，保持存活令牌不变、零空窗且不把子锁移离原位', async () => {
    const root = await makeTempDir('session-mutex-race-stale', created);
    const mutexFile = sessionWriteMutexPath(root);
    await mkdir(dirname(mutexFile), { recursive: true });

    const staleRecord = {
      pid: 2_147_483_647,
      host: hostname(),
      sessionId: 'S-RACE',
      token: 'stale-token-1',
      acquiredAt: new Date(Date.now() - 120_000).toISOString(),
      acquiredAtMs: Date.now() - 120_000,
    };
    const livePayload = `${JSON.stringify(
      {
        pid: process.pid,
        host: hostname(),
        sessionId: 'S-RACE',
        token: 'live-token-2',
        acquiredAt: new Date().toISOString(),
        acquiredAtMs: Date.now(),
      },
      null,
      2,
    )}\n`;

    await writeFile(mutexFile, `${JSON.stringify(staleRecord, null, 2)}\n`, 'utf8');
    const thirdWriterResults: Array<Awaited<ReturnType<typeof withSessionWriteMutex<string>>>> = [];
    raceHook.onBeforeReclaimLockOpen = async () => {
      await writeFile(mutexFile, livePayload, 'utf8');
      // 模拟第三位并发写入者：因 session-write.lock 从未移离原位，绝不可能趁空窗获锁。
      thirdWriterResults.push(
        await withSessionWriteMutex(
          root,
          { sessionId: 'S-RACE', waitTimeoutMs: 0, staleMs: 60_000 },
          () => Promise.resolve('third-writer-must-not-run'),
        ),
      );
    };

    const result = await withSessionWriteMutex(
      root,
      { sessionId: 'S-RACE', waitTimeoutMs: 0, staleMs: 60_000 },
      () => Promise.resolve('should-not-acquire'),
    );

    expect(raceHook.movedMutexOutOfPlace).toBe(false);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics[0]?.code).toBe('git.lock_conflict');
    }
    expect(thirdWriterResults).toHaveLength(1);
    expect(thirdWriterResults[0]?.ok).toBe(false);
    expect(await readFile(mutexFile, 'utf8')).toBe(livePayload);
    const entries = await readdir(dirname(mutexFile));
    expect(entries).toEqual(['session-write.lock']);
  });

  it('回收陈旧损坏子锁时若竞态替换为存活令牌，保留存活令牌且无残留元锁或临时文件', async () => {
    const root = await makeTempDir('session-mutex-race-corrupt', created);
    const mutexFile = sessionWriteMutexPath(root);
    await mkdir(dirname(mutexFile), { recursive: true });

    await writeFile(mutexFile, '{corrupt', 'utf8');
    const oldTime = new Date(Date.now() - 10_000);
    await utimes(mutexFile, oldTime, oldTime);

    const livePayload = `${JSON.stringify(
      {
        pid: process.pid,
        host: hostname(),
        sessionId: 'S-RACE',
        token: 'live-token-3',
        acquiredAt: new Date().toISOString(),
        acquiredAtMs: Date.now(),
      },
      null,
      2,
    )}\n`;

    raceHook.onBeforeReclaimLockOpen = async () => {
      await writeFile(mutexFile, livePayload, 'utf8');
    };

    const result = await withSessionWriteMutex(
      root,
      { sessionId: 'S-RACE', waitTimeoutMs: 0, staleMs: 60_000 },
      () => Promise.resolve('should-not-acquire'),
    );

    expect(raceHook.movedMutexOutOfPlace).toBe(false);
    expect(result.ok).toBe(false);
    expect(await readFile(mutexFile, 'utf8')).toBe(livePayload);
    expect(await readdir(dirname(mutexFile))).toEqual(['session-write.lock']);
  });

  it('回收确实陈旧的空文件时原地原子替换，完成后无残留文件', async () => {
    const root = await makeTempDir('session-mutex-reclaim-empty', created);
    const mutexFile = sessionWriteMutexPath(root);
    await mkdir(dirname(mutexFile), { recursive: true });

    await writeFile(mutexFile, '', 'utf8');
    const oldTime = new Date(Date.now() - 10_000);
    await utimes(mutexFile, oldTime, oldTime);

    const result = await withSessionWriteMutex(
      root,
      { sessionId: 'S-RACE', waitTimeoutMs: 0, staleMs: 60_000 },
      () => Promise.resolve('reclaimed-empty'),
    );

    expect(raceHook.movedMutexOutOfPlace).toBe(false);
    expect(result).toEqual({ ok: true, value: 'reclaimed-empty' });
    expect(existsSync(mutexFile)).toBe(false);
    expect(await readdir(dirname(mutexFile))).toEqual([]);
  });

  it('A-1：多名并发回收者竞争同一陈旧锁时严格互斥，且存活持有者释放后绝不复活已释放锁', async () => {
    const root = await makeTempDir('session-mutex-reclaim-mutex', created);
    const mutexFile = sessionWriteMutexPath(root);
    await mkdir(dirname(mutexFile), { recursive: true });

    // 场景 1：6 个并发写入者同时撞上同一个陈旧子锁，必须严格串行（maxOverlap === 1），零空窗且无残留。
    await writeFile(
      mutexFile,
      `${JSON.stringify(
        {
          pid: 2_147_483_647,
          host: hostname(),
          sessionId: 'S-CONC',
          token: 'dead-token-0',
          acquiredAt: new Date(Date.now() - 120_000).toISOString(),
          acquiredAtMs: Date.now() - 120_000,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    let active = 0;
    let maxOverlap = 0;
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        withSessionWriteMutex(
          root,
          { sessionId: 'S-CONC', waitTimeoutMs: 5_000, pollIntervalMs: 10, staleMs: 60_000 },
          async () => {
            active += 1;
            maxOverlap = Math.max(maxOverlap, active);
            expect(existsSync(mutexFile)).toBe(true);
            await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
            active -= 1;
            return idx;
          },
        ),
      ),
    );

    expect(raceHook.movedMutexOutOfPlace).toBe(false);
    expect(results.every((entry) => entry.ok)).toBe(true);
    expect(maxOverlap).toBe(1);
    expect(existsSync(mutexFile)).toBe(false);
    expect(await readdir(dirname(mutexFile))).toEqual([]);

    // 场景 2：回收者刚看到陈旧锁，并发的存活持有者完成业务并已释放子锁 -> 绝不复活已释放的存活锁。
    await writeFile(
      mutexFile,
      `${JSON.stringify(
        {
          pid: 2_147_483_647,
          host: hostname(),
          sessionId: 'S-CONC',
          token: 'dead-token-1',
          acquiredAt: new Date(Date.now() - 120_000).toISOString(),
          acquiredAtMs: Date.now() - 120_000,
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    let liveHolderRan = false;
    raceHook.onBeforeReclaimLockOpen = async () => {
      const liveRes = await withSessionWriteMutex(
        root,
        { sessionId: 'S-CONC', waitTimeoutMs: 2_000, staleMs: 60_000 },
        async () => {
          liveHolderRan = true;
          await new Promise((resolvePromise) => setTimeout(resolvePromise, 15));
          return 'live-done';
        },
      );
      expect(liveRes).toEqual({ ok: true, value: 'live-done' });
      expect(existsSync(mutexFile)).toBe(false);
    };

    const afterLiveRelease = await withSessionWriteMutex(
      root,
      { sessionId: 'S-CONC', waitTimeoutMs: 2_000, staleMs: 60_000 },
      () => Promise.resolve('reclaimer-after-release'),
    );

    expect(liveHolderRan).toBe(true);
    expect(afterLiveRelease).toEqual({ ok: true, value: 'reclaimer-after-release' });
    expect(existsSync(mutexFile)).toBe(false);
    expect(await readdir(dirname(mutexFile))).toEqual([]);
  });

  it('A-1：已过期持有者在被接管后收尾释放，绝不误删新持有者的锁；孤儿 .reclaim.lock 可安全清理', async () => {
    const root = await makeTempDir('session-mutex-orphan-reclaim', created);
    const mutexFile = sessionWriteMutexPath(root);
    const reclaimLockFile = `${mutexFile}.reclaim.lock`;
    await mkdir(dirname(mutexFile), { recursive: true });

    // 1. 预置已死 PID 的孤儿 .reclaim.lock 与陈旧 session-write.lock，验证自愈接管。
    await writeFile(
      reclaimLockFile,
      `${JSON.stringify({
        pid: 2_147_483_647,
        host: hostname(),
        token: 'orphan-reclaim',
        acquiredAtMs: Date.now() - 10_000,
      })}\n`,
      'utf8',
    );
    await writeFile(
      mutexFile,
      `${JSON.stringify({
        pid: 2_147_483_647,
        host: hostname(),
        sessionId: 'S-ORPHAN',
        token: 'stale-holder',
        acquiredAt: new Date(Date.now() - 120_000).toISOString(),
        acquiredAtMs: Date.now() - 120_000,
      })}\n`,
      'utf8',
    );

    const recovered = await withSessionWriteMutex(
      root,
      { sessionId: 'S-ORPHAN', waitTimeoutMs: 1_000, staleMs: 60_000 },
      () => Promise.resolve('recovered-ok'),
    );
    expect(recovered).toEqual({ ok: true, value: 'recovered-ok' });
    expect(await readdir(dirname(mutexFile))).toEqual([]);

    // 2. 持有者 1 超过 staleMs 后被持有者 2 就地接管；持有者 1 稍后退出时绝不得删掉持有者 2 的锁。
    let clock = 1_700_000_000_000;
    let holder1Entered!: () => void;
    const holder1Ready = new Promise<void>((resolvePromise) => {
      holder1Entered = resolvePromise;
    });
    let releaseHolder1!: () => void;
    const holder1Gate = new Promise<void>((resolvePromise) => {
      releaseHolder1 = resolvePromise;
    });
    let holder2Entered!: () => void;
    const holder2Ready = new Promise<void>((resolvePromise) => {
      holder2Entered = resolvePromise;
    });
    let releaseHolder2!: () => void;
    const holder2Gate = new Promise<void>((resolvePromise) => {
      releaseHolder2 = resolvePromise;
    });

    const holder1Task = withSessionWriteMutex(
      root,
      { sessionId: 'S-EXP', staleMs: 5_000, now: () => clock },
      async () => {
        holder1Entered();
        await holder1Gate;
        return 'holder-1';
      },
    );
    await holder1Ready;

    // 拨快时钟使 holder1 过期，holder2 就地接管。
    clock += 10_000;
    const holder2Task = withSessionWriteMutex(
      root,
      { sessionId: 'S-EXP', staleMs: 5_000, waitTimeoutMs: 1_000, now: () => clock },
      async () => {
        holder2Entered();
        await holder2Gate;
        return 'holder-2';
      },
    );
    await holder2Ready;

    const holder2Token = (JSON.parse(await readFile(mutexFile, 'utf8')) as { token: string }).token;

    // 放行已过期的 holder1 完成并执行 releaseSessionWriteMutex：holder2 的锁必须纹丝不动。
    releaseHolder1();
    expect(await holder1Task).toEqual({ ok: true, value: 'holder-1' });
    expect(existsSync(mutexFile)).toBe(true);
    expect((JSON.parse(await readFile(mutexFile, 'utf8')) as { token: string }).token).toBe(
      holder2Token,
    );

    // 放行 holder2 完成并清理。
    releaseHolder2();
    expect(await holder2Task).toEqual({ ok: true, value: 'holder-2' });
    expect(await readdir(dirname(mutexFile))).toEqual([]);
  });
});
