/**
 * 项目锁 `.lock`（project-layout.md §7 G2-10～G2-14、skill-commands.md §4、ADR-0003 / D-039）。
 *
 * 这几条用例把红线的语义钉在测试里，而不只是注释里：
 * - **进程被中断或界面刷新不自动解锁**：本包没有「清陈旧锁」的函数，`withProjectLock`
 *   的 `finally` 在进程被强杀时根本不会执行；
 * - **陈旧锁只展示持有者与时间，不自动清理**：`describeLock` 只描述、不动作；
 * - **`mode: 'session'` 结束后不释放**：只有 `session end` / 人工 force-unlock 才放人。
 */

import { readFile, writeFile } from 'node:fs/promises';

import { afterEach, describe, expect, it } from 'vitest';

import {
  describeLock,
  isPidAlive,
  lockConflictDiagnostic,
  lockFilePath,
  projectFilePath,
  readLockInfo,
  resolveWritePermission,
  withProjectLock,
  type LockInfo,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const created: string[] = [];

afterEach(async () => {
  for (const dir of created.splice(0)) await removeTempDir(dir);
});

/** 一个形状合法的锁记录（G2-11 四必填 + D-039 三可选中的一个子集）。 */
function lockRecord(overrides: Partial<LockInfo> = {}): LockInfo {
  return {
    pid: 4242,
    host: 'OTHER-PC',
    startedAt: '2026-10-18T09:00:00.000Z',
    appVersion: '0.1.0',
    ...overrides,
  };
}

/** 直接写一把锁，绕开被测的获取逻辑（用于构造前置状态）。 */
async function writeLock(root: string, value: unknown): Promise<void> {
  await writeFile(lockFilePath(root), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * `withProjectLock` 的 `fn` 要求 `() => Promise<T>`；不需要 await 的桩用这个包一层，
 * 免得 `@typescript-eslint/require-await` 把「为了满足类型而写 async」判成错误。
 */
function resolves<T>(value: T): Promise<T> {
  return Promise.resolve(value);
}

describe('readLockInfo：读锁', () => {
  it('没有锁文件时返回 ok:true + null（不是错误）', async () => {
    const root = await makeTempDir('lock', created);
    expect(await readLockInfo(root)).toEqual({ ok: true, value: null });
  });

  it('读回四个必填字段，且不给可选字段补默认值', async () => {
    const root = await makeTempDir('lock', created);
    await writeLock(root, lockRecord());

    const result = await readLockInfo(root);
    if (!result.ok) throw new Error('unreachable');
    expect(result.value).toEqual(lockRecord());
    // 关键：旧版本写的锁不能凭空多出 mode，否则「session 锁」判定会失真。
    expect(result.value?.mode).toBeUndefined();
  });

  it('三个可选字段原样读出', async () => {
    const root = await makeTempDir('lock', created);
    const record = lockRecord({ mode: 'session', sessionId: 'S-1', task: 'import-assets' });
    await writeLock(root, record);

    const result = await readLockInfo(root);
    if (!result.ok) throw new Error('unreachable');
    expect(result.value).toEqual(record);
  });

  it('容忍 BOM', async () => {
    const root = await makeTempDir('lock', created);
    await writeFile(lockFilePath(root), `\uFEFF${JSON.stringify(lockRecord())}`, 'utf8');

    const result = await readLockInfo(root);
    expect(result.ok).toBe(true);
  });

  it('缺必填字段时按「有锁」处理：ok:false + git.lock_conflict（G2-14）', async () => {
    const root = await makeTempDir('lock', created);
    await writeLock(root, { pid: 4242, host: 'OTHER-PC' });

    const result = await readLockInfo(root);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.diagnostics[0]).toEqual(
      expect.objectContaining({
        code: 'git.lock_conflict',
        params: { lockPath: lockFilePath(root), pid: 0, holder: 'unparsable' },
      }),
    );
  });

  it('不是 JSON 时同样按「有锁」处理', async () => {
    const root = await makeTempDir('lock', created);
    await writeFile(lockFilePath(root), 'not json at all', 'utf8');

    const result = await readLockInfo(root);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.diagnostics[0]?.params['holder']).toBe('unparsable');
  });

  it('mode 不是 process / session 时判为不可解析', async () => {
    const root = await makeTempDir('lock', created);
    await writeLock(root, lockRecord({ mode: 'weird' as unknown as 'process' }));

    const result = await readLockInfo(root);
    expect(result.ok).toBe(false);
  });
});

describe('withProjectLock：取锁与释放', () => {
  it('无锁时取锁、执行、结束后释放', async () => {
    const root = await makeTempDir('lock', created);

    const result = await withProjectLock(root, { appVersion: '0.1.0' }, async () => {
      // 持锁期间磁盘上必须有锁，且 pid 是本进程。
      const held = await readLockInfo(root);
      if (!held.ok || held.value === null) throw new Error('锁应该在磁盘上');
      expect(held.value.pid).toBe(process.pid);
      expect(held.value.appVersion).toBe('0.1.0');
      expect(held.value.mode).toBe('process');
      return 'done';
    });

    expect(result).toEqual({ ok: true, value: 'done' });
    // 进程模式：fn 返回后释放。
    expect(await readLockInfo(root)).toEqual({ ok: true, value: null });
  });

  it('锁记录的字段顺序照 G2-11 + D-039 写，方便人直接打开看', async () => {
    const root = await makeTempDir('lock', created);

    await withProjectLock(
      root,
      { appVersion: '0.1.0', sessionId: 'S-9', task: 'save' },
      async () => {
        const raw = JSON.parse(await readFile(lockFilePath(root), 'utf8')) as unknown;
        expect(Object.keys(raw as Record<string, unknown>)).toEqual([
          'pid',
          'host',
          'startedAt',
          'appVersion',
          'mode',
          'sessionId',
          'task',
        ]);
      },
    );
  });

  it('fn 抛错时也释放锁，并把异常向外传（红线 7 的边界：异常不是中断）', async () => {
    const root = await makeTempDir('lock', created);

    await expect(
      withProjectLock(root, { appVersion: '0.1.0' }, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');

    expect(await readLockInfo(root)).toEqual({ ok: true, value: null });
  });

  it('错误带 keepLock 标记时保留本轮锁，不按路径删除后来者', async () => {
    const root = await makeTempDir('lock', created);
    const held = Object.assign(new Error('keep-the-lock'), { keepLock: true });

    await expect(
      withProjectLock(root, { appVersion: '0.1.0' }, () => Promise.reject(held)),
    ).rejects.toThrow('keep-the-lock');

    const after = await readLockInfo(root);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.value?.pid).toBe(process.pid);
    expect(after.value?.mode).toBe('process');
  });

  it('已有锁时返回 git.lock_conflict，且不执行 fn', async () => {
    const root = await makeTempDir('lock', created);
    await writeLock(root, lockRecord());

    let ran = false;
    const result = await withProjectLock(root, { appVersion: '0.1.0' }, () => {
      ran = true;
      return resolves('should-not-run');
    });

    expect(ran).toBe(false);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('unreachable');
    expect(result.diagnostics[0]).toEqual(
      expect.objectContaining({
        code: 'git.lock_conflict',
        params: { lockPath: lockFilePath(root), pid: 4242, holder: 'OTHER-PC' },
      }),
    );
    // 别人的锁不能被我们动。
    const current = await readLockInfo(root);
    if (!current.ok) throw new Error('unreachable');
    expect(current.value?.pid).toBe(4242);
  });

  it('锁文件损坏时拒绝写入（不能当成没有锁）', async () => {
    const root = await makeTempDir('lock', created);
    await writeFile(lockFilePath(root), '{ broken', 'utf8');

    let ran = false;
    const result = await withProjectLock(root, { appVersion: '0.1.0' }, () => {
      ran = true;
      return resolves(1);
    });

    expect(ran).toBe(false);
    expect(result.ok).toBe(false);
  });

  it('mode:session 结束后**不**释放锁（只有 session end / force-unlock 才放）', async () => {
    const root = await makeTempDir('lock', created);

    const result = await withProjectLock(
      root,
      { appVersion: '0.1.0', mode: 'session', sessionId: 'S-1' },
      () => resolves('ok'),
    );
    expect(result.ok).toBe(true);

    const current = await readLockInfo(root);
    if (!current.ok) throw new Error('unreachable');
    expect(current.value?.mode).toBe('session');
    expect(current.value?.sessionId).toBe('S-1');
  });

  it('同 sessionId 重入直接复用：不取新锁、不改写锁、结束后仍保留', async () => {
    const root = await makeTempDir('lock', created);
    const context = { appVersion: '0.1.0', mode: 'session' as const, sessionId: 'S-1' };

    await withProjectLock(root, context, () => resolves('first'));
    const first = await readLockInfo(root);
    if (!first.ok || first.value === null) throw new Error('unreachable');

    const second = await withProjectLock(root, context, () => resolves('second'));
    expect(second).toEqual({ ok: true, value: 'second' });

    const after = await readLockInfo(root);
    if (!after.ok) throw new Error('unreachable');
    // startedAt 没变 = 没有重新取锁。
    expect(after.value?.startedAt).toBe(first.value.startedAt);
  });

  it('不同 sessionId 视为冲突', async () => {
    const root = await makeTempDir('lock', created);
    await withProjectLock(root, { appVersion: '0.1.0', mode: 'session', sessionId: 'S-1' }, () =>
      resolves('ok'),
    );

    const result = await withProjectLock(
      root,
      { appVersion: '0.1.0', mode: 'session', sessionId: 'S-2' },
      () => resolves('nope'),
    );
    expect(result.ok).toBe(false);
  });

  it('并发 withProjectLock 竞态下仅允许一个获胜方，失败方返回 git.lock_conflict 且不覆盖 .lock', async () => {
    const root = await makeTempDir('lock-race', created);
    const [resA, resB] = await Promise.all([
      withProjectLock(root, { appVersion: '0.1.0', mode: 'session', sessionId: 'S-A' }, () =>
        resolves('winner-A'),
      ),
      withProjectLock(root, { appVersion: '0.1.0', mode: 'session', sessionId: 'S-B' }, () =>
        resolves('winner-B'),
      ),
    ]);

    const winners = [
      { id: 'S-A', res: resA },
      { id: 'S-B', res: resB },
    ].filter((entry) => entry.res.ok);
    const losers = [
      { id: 'S-A', res: resA },
      { id: 'S-B', res: resB },
    ].filter((entry) => !entry.res.ok);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    const loserRes = losers[0]!.res;
    expect(loserRes.ok).toBe(false);
    if (!loserRes.ok) {
      expect(loserRes.diagnostics[0]?.code).toBe('git.lock_conflict');
    }

    const current = await readLockInfo(root);
    expect(current.ok).toBe(true);
    if (current.ok) {
      expect(current.value?.sessionId).toBe(winners[0]!.id);
    }
  });
});

describe('isPidAlive', () => {
  it('当前进程存活', () => {
    expect(isPidAlive(process.pid)).toBe(true);
  });

  it('非正整数一律判死（不能靠 process.kill 的副作用）', () => {
    expect(isPidAlive(0)).toBe(false);
    expect(isPidAlive(-1)).toBe(false);
    expect(isPidAlive(1.5)).toBe(false);
    expect(isPidAlive(Number.NaN)).toBe(false);
  });
});

describe('describeLock：只描述，不动作', () => {
  it('没有锁', () => {
    expect(describeLock(null)).toEqual({ kind: 'none', pidAlive: false, safeToUnlock: false });
  });

  it('process 锁：无论 pid 是否存活都不允许自动解除', () => {
    const description = describeLock(lockRecord({ pid: process.pid }));
    expect(description.kind).toBe('process');
    expect(description.pidAlive).toBe(true);
    expect(description.safeToUnlock).toBe(false);
  });

  it('session 锁 + 自己的 sessionId = session-mine', () => {
    const description = describeLock(lockRecord({ mode: 'session', sessionId: 'S-1' }), 'S-1');
    expect(description.kind).toBe('session-mine');
  });

  it('session 锁 + pid 不存活 = 陈旧锁，允许人工解除', () => {
    const description = describeLock(
      lockRecord({ pid: 2_147_483_647, mode: 'session', sessionId: 'S-1' }),
      'S-2',
    );
    expect(description.kind).toBe('session-other');
    expect(description.pidAlive).toBe(false);
    expect(description.safeToUnlock).toBe(true);
  });

  it('session 锁 + pid 存活 = 只读打开，禁用解除', () => {
    const description = describeLock(
      lockRecord({ pid: process.pid, mode: 'session', sessionId: 'S-1' }),
      'S-2',
    );
    expect(description.pidAlive).toBe(true);
    expect(description.safeToUnlock).toBe(false);
  });
});

describe('resolveWritePermission：写入门禁判定', () => {
  it('无锁 + 版本正常 → 可写', async () => {
    const root = await makeTempDir('lock', created);
    await writeSampleProject(root);

    expect(await resolveWritePermission(root)).toEqual({
      ok: true,
      value: { writable: true, blockedBy: 'none', lock: null },
    });
  });

  it('schemaVersion 过高 → blockedBy:version（G2-19：只读打开）', async () => {
    const root = await makeTempDir('lock', created);
    await writeFile(projectFilePath(root), JSON.stringify({ schemaVersion: 2, site: {} }), 'utf8');

    const result = await resolveWritePermission(root);
    if (!result.ok) throw new Error('unreachable');
    expect(result.value.writable).toBe(false);
    expect(result.value.blockedBy).toBe('version');
  });

  it('别人的 session 锁 → blockedBy:lock', async () => {
    const root = await makeTempDir('lock', created);
    await writeSampleProject(root);
    await writeLock(root, lockRecord({ mode: 'session', sessionId: 'S-1' }));

    const result = await resolveWritePermission(root, 'S-2');
    if (!result.ok) throw new Error('unreachable');
    expect(result.value.writable).toBe(false);
    expect(result.value.blockedBy).toBe('lock');
    expect(result.value.lock?.sessionId).toBe('S-1');
  });

  it('自己的 session 锁 → 可写', async () => {
    const root = await makeTempDir('lock', created);
    await writeSampleProject(root);
    await writeLock(root, lockRecord({ mode: 'session', sessionId: 'S-1' }));

    const result = await resolveWritePermission(root, 'S-1');
    if (!result.ok) throw new Error('unreachable');
    expect(result.value.writable).toBe(true);
  });

  it('process 锁 → 一律 blockedBy:lock（没有「自己的」这一说）', async () => {
    const root = await makeTempDir('lock', created);
    await writeSampleProject(root);
    await writeLock(root, lockRecord({ pid: process.pid }));

    const result = await resolveWritePermission(root, 'S-1');
    if (!result.ok) throw new Error('unreachable');
    expect(result.value.blockedBy).toBe('lock');
  });

  it('锁文件损坏时返回 Result.ok:false，而不是「没有锁」', async () => {
    const root = await makeTempDir('lock', created);
    await writeSampleProject(root);
    await writeFile(lockFilePath(root), '{ broken', 'utf8');

    const result = await resolveWritePermission(root);
    expect(result.ok).toBe(false);
  });
});

describe('lockConflictDiagnostic', () => {
  it('形状照 diagnostics.md §6.8：code / params 三键 / target repo+git', () => {
    const diagnostic = lockConflictDiagnostic('E:\\proj\\.lock', 4242, 'OTHER-PC');
    expect(diagnostic).toEqual({
      code: 'git.lock_conflict',
      severity: 'error',
      params: { lockPath: 'E:\\proj\\.lock', pid: 4242, holder: 'OTHER-PC' },
      target: { kind: 'repo', id: 'git' },
      evidence: { path: 'E:\\proj\\.lock' },
    });
  });
});

describe('releaseLockIfMatches', () => {
  it('拒绝误删 startedAt 或 sessionId 已变化的新锁，仅在完全匹配时释放', async () => {
    const { releaseLockIfMatches } = await import('../../../packages/project-io/src/lock.js');
    const root = await makeTempDir('lock-release', created);
    await writeSampleProject(root);
    const original = {
      pid: process.pid,
      host: 'host-a',
      startedAt: '2026-12-24T10:00:00.000Z',
      appVersion: '0.1.0',
      mode: 'session' as const,
      sessionId: '01ARZ3NDEKTSV4RRFFQ69G5FA1',
    };
    const replacement = {
      ...original,
      startedAt: '2026-12-24T10:00:01.000Z',
      sessionId: '01ARZ3NDEKTSV4RRFFQ69G5FA2',
    };
    await writeFile(lockFilePath(root), JSON.stringify(replacement), 'utf8');
    expect(await releaseLockIfMatches(root, original)).toBe(false);
    expect(await readLockInfo(root)).toMatchObject({ ok: true, value: replacement });
    expect(await releaseLockIfMatches(root, replacement)).toBe(true);
    expect(await readLockInfo(root)).toMatchObject({ ok: true, value: null });
  });

  it('schemaVersion=2 但字段非法的 project.json 返回 blockedBy: version 而非抛异常', async () => {
    const root = await makeTempDir('lock-invalid-v2', created);
    await writeFile(
      projectFilePath(root),
      JSON.stringify({ schemaVersion: 2, invalidShape: true }),
      'utf8',
    );
    const perm = await resolveWritePermission(root, undefined, 'block-project');
    expect(perm).toEqual({
      ok: true,
      value: { writable: false, blockedBy: 'version', lock: null },
    });
  });
});
