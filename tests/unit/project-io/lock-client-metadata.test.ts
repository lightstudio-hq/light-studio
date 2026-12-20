/**
 * Track 1A 单元测试：`@psb/project-io` 锁客户端元信息、锁状态描述、红线 7 与焦点上下文。
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import * as projectIo from '../../../packages/project-io/src/index.js';
import {
  AI_FOCUS_FILE_NAME,
  AI_POLICY_FILE_NAME,
  DEFAULT_AI_FOCUS_MAX_AGE_MS,
  STUDIO_DIR_NAME,
  aiFocusFilePath,
  aiPolicyFilePath,
  clearAiFocus,
  describeLock,
  describeLockState,
  isAiFocusStale,
  lockFilePath,
  readAiFocus,
  readLockInfo,
  resolveWritePermission,
  studioDirPath,
  withProjectLock,
  writeAiFocus,
  type AiFocusSelection,
  type LockInfo,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir, writeSampleProject } from './helpers.js';

const created: string[] = [];

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await removeTempDir(dir);
  }
});

function baseLock(overrides: Partial<LockInfo> = {}): LockInfo {
  return {
    pid: 4242,
    host: 'TEST-HOST',
    startedAt: '2026-12-18T08:00:00.000Z',
    appVersion: '0.1.0',
    ...overrides,
  };
}

async function writeRawLock(root: string, content: string): Promise<void> {
  await writeFile(lockFilePath(root), content, 'utf8');
}

describe('LockInfo.clientName 解析与序列化（向后兼容旧版 .lock）', () => {
  it('withProjectLock 写入并保留可选 clientName，缺省时不落盘多余字段', async () => {
    const root = await makeTempDir('lock-client', created);

    await withProjectLock(
      root,
      {
        appVersion: '0.1.0',
        mode: 'session',
        sessionId: 'S-CLIENT-1',
        task: 'curate',
        clientName: 'codex-cli',
      },
      async () => {
        const raw = JSON.parse(await readFile(lockFilePath(root), 'utf8')) as Record<
          string,
          unknown
        >;
        expect(raw['clientName']).toBe('codex-cli');
        expect(Object.keys(raw)).toEqual([
          'pid',
          'host',
          'startedAt',
          'appVersion',
          'mode',
          'sessionId',
          'task',
          'clientName',
        ]);
      },
    );

    const read = await readLockInfo(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value?.clientName).toBe('codex-cli');

    // 未传 clientName 时不写出 clientName 键
    const rootWithoutClient = await makeTempDir('lock-no-client', created);
    await withProjectLock(rootWithoutClient, { appVersion: '0.1.0' }, async () => {
      const raw = JSON.parse(await readFile(lockFilePath(rootWithoutClient), 'utf8')) as Record<
        string,
        unknown
      >;
      expect('clientName' in raw).toBe(false);
    });
  });

  it('旧版 .lock（无 clientName/mode/sessionId/task）可正常解析，不补默认值', async () => {
    const root = await makeTempDir('lock-legacy', created);
    const legacy = baseLock();
    await writeRawLock(root, `${JSON.stringify(legacy, null, 2)}\n`);

    const read = await readLockInfo(root);
    expect(read).toEqual({ ok: true, value: legacy });
    if (!read.ok) return;
    expect(read.value?.clientName).toBeUndefined();
    expect(read.value?.mode).toBeUndefined();
  });

  it('非法 clientName（空串或非字符串）按不可解析锁拒绝', async () => {
    for (const badClientName of ['', 123, null, {}]) {
      const root = await makeTempDir('lock-bad-client', created);
      await writeRawLock(
        root,
        JSON.stringify({
          ...baseLock({ mode: 'session', sessionId: 'S-1' }),
          clientName: badClientName,
        }),
      );
      const read = await readLockInfo(root);
      expect(read.ok).toBe(false);
    }
  });

  it('transport 支持 local / remote-http，缺省不落盘，非法值拒解析，且 describeLockState 保持 safeToForceUnlock=false', async () => {
    const rootRemote = await makeTempDir('lock-transport-remote', created);
    await withProjectLock(
      rootRemote,
      {
        appVersion: '0.1.0',
        mode: 'session',
        sessionId: 'S-REMOTE-1',
        clientName: 'remote-claude',
        transport: 'remote-http',
      },
      async () => {
        const raw = JSON.parse(await readFile(lockFilePath(rootRemote), 'utf8')) as Record<
          string,
          unknown
        >;
        expect(raw['transport']).toBe('remote-http');
        expect(Object.keys(raw)).toEqual([
          'pid',
          'host',
          'startedAt',
          'appVersion',
          'mode',
          'sessionId',
          'clientName',
          'transport',
        ]);
      },
    );

    const readRemote = await readLockInfo(rootRemote);
    expect(readRemote.ok).toBe(true);
    if (readRemote.ok) {
      expect(readRemote.value?.transport).toBe('remote-http');
    }
    const remoteState = await describeLockState(rootRemote, 'S-OTHER');
    expect(remoteState.ok).toBe(true);
    if (remoteState.ok) {
      expect(remoteState.value.pidAlive).toBe(true);
      expect(remoteState.value.safeToUnlock).toBe(false);
      expect(remoteState.value.safeToForceUnlock).toBe(false);
    }

    const rootLocal = await makeTempDir('lock-transport-local', created);
    await withProjectLock(
      rootLocal,
      {
        appVersion: '0.1.0',
        mode: 'session',
        sessionId: 'S-LOCAL-1',
        transport: 'local',
      },
      async () => {
        const raw = JSON.parse(await readFile(lockFilePath(rootLocal), 'utf8')) as Record<
          string,
          unknown
        >;
        expect(raw['transport']).toBe('local');
      },
    );

    const rootDefault = await makeTempDir('lock-transport-default', created);
    await withProjectLock(
      rootDefault,
      { appVersion: '0.1.0', mode: 'session', sessionId: 'S-LEGACY-1' },
      async () => {
        const raw = JSON.parse(await readFile(lockFilePath(rootDefault), 'utf8')) as Record<
          string,
          unknown
        >;
        expect('transport' in raw).toBe(false);
      },
    );

    for (const badTransport of ['', 'stdio', 42, null, {}]) {
      const rootBad = await makeTempDir('lock-transport-bad', created);
      await writeRawLock(
        rootBad,
        JSON.stringify({
          ...baseLock({ mode: 'session', sessionId: 'S-BAD' }),
          transport: badTransport,
        }),
      );
      expect((await readLockInfo(rootBad)).ok).toBe(false);
    }
  });
});

describe('describeLockState 与红线 7（严禁自动解锁/TTL/心跳）', () => {
  it('无锁与损坏锁均给出准确的状态描述，且损坏锁 safeToForceUnlock=false', async () => {
    const root = await makeTempDir('lock-state-basic', created);

    const none = await describeLockState(root);
    expect(none).toEqual({
      ok: true,
      value: {
        kind: 'none',
        pidAlive: false,
        safeToUnlock: false,
        safeToForceUnlock: false,
        lock: null,
        readable: true,
      },
    });

    await writeRawLock(root, '{ broken-json');
    const broken = await describeLockState(root);
    expect(broken).toEqual({
      ok: true,
      value: {
        kind: 'unparsable',
        pidAlive: false,
        safeToUnlock: false,
        safeToForceUnlock: false,
        lock: null,
        readable: false,
      },
    });
  });

  it.each([
    {
      label: 'process 锁（存活 PID）不允许强制解锁',
      lock: baseLock({ pid: process.pid, mode: 'process' }),
      sessionId: undefined,
      expectedKind: 'process',
      expectedAlive: true,
      expectedSafe: false,
    },
    {
      label: 'process 锁（已死 PID）仍不允许强制解锁',
      lock: baseLock({ pid: 2_147_483_647, mode: 'process' }),
      sessionId: undefined,
      expectedKind: 'process',
      expectedAlive: false,
      expectedSafe: false,
    },
    {
      label: 'session 锁 + 同 sessionId = session-mine，safeToForceUnlock=false',
      lock: baseLock({ pid: 2_147_483_647, mode: 'session', sessionId: 'S-MINE' }),
      sessionId: 'S-MINE',
      expectedKind: 'session-mine',
      expectedAlive: false,
      expectedSafe: false,
    },
    {
      label: 'session 锁 + 存活 PID = 只读锁定，safeToForceUnlock=false',
      lock: baseLock({
        pid: process.pid,
        mode: 'session',
        sessionId: 'S-LIVE',
        clientName: 'cursor',
      }),
      sessionId: 'S-OTHER',
      expectedKind: 'session-other',
      expectedAlive: true,
      expectedSafe: false,
    },
    {
      label: 'session 锁 + 已死 PID = 异常中断陈旧锁，safeToForceUnlock=true',
      lock: baseLock({
        pid: 2_147_483_647,
        mode: 'session',
        sessionId: 'S-DEAD',
        clientName: 'claude-code',
      }),
      sessionId: 'S-OTHER',
      expectedKind: 'session-other',
      expectedAlive: false,
      expectedSafe: true,
    },
  ])('$label', async ({ lock, sessionId, expectedKind, expectedAlive, expectedSafe }) => {
    const root = await makeTempDir('lock-state-matrix', created);
    await writeRawLock(root, JSON.stringify(lock));

    const state = await describeLockState(root, sessionId);
    expect(state.ok).toBe(true);
    if (!state.ok) return;
    expect(state.value.kind).toBe(expectedKind);
    expect(state.value.pidAlive).toBe(expectedAlive);
    expect(state.value.safeToUnlock).toBe(expectedSafe);
    expect(state.value.safeToForceUnlock).toBe(expectedSafe);
    expect(state.value.readable).toBe(true);
    expect(state.value.lock).toEqual(lock);

    // describeLock 与 describeLockState 保持同源语义
    const legacyDesc = describeLock(lock, sessionId);
    expect(state.value.kind).toBe(legacyDesc.kind);
    expect(state.value.pidAlive).toBe(legacyDesc.pidAlive);
    expect(state.value.safeToForceUnlock).toBe(legacyDesc.safeToUnlock);
  });

  it('红线 7：@psb/project-io 不导出任何自动清锁/TTL/心跳函数，且陈旧锁读取后逐字节保留', async () => {
    const exportedKeys = Object.keys(projectIo);
    for (const forbiddenPattern of [
      /clear.*lock/i,
      /auto.*unlock/i,
      /ttl/i,
      /heartbeat/i,
      /renew/i,
    ]) {
      expect(exportedKeys.some((key) => forbiddenPattern.test(key))).toBe(false);
    }

    const root = await makeTempDir('lock-redline7', created);
    await writeSampleProject(root);
    const ancientRaw = `${JSON.stringify(
      baseLock({
        pid: 2_147_483_647,
        startedAt: '2020-01-01T00:00:00.000Z',
        mode: 'session',
        sessionId: 'S-ANCIENT',
        clientName: 'old-agent',
      }),
      null,
      2,
    )}\n`;
    await writeRawLock(root, ancientRaw);

    await describeLockState(root);
    await readLockInfo(root);
    const perm = await resolveWritePermission(root, 'S-OTHER');
    expect(perm).toMatchObject({ ok: true, value: { writable: false, blockedBy: 'lock' } });

    expect(existsSync(lockFilePath(root))).toBe(true);
    expect(await readFile(lockFilePath(root), 'utf8')).toBe(ancientRaw);
  });
});

describe('.studio/ai-focus.json 焦点上下文读写与 2 小时过期判定', () => {
  it('路径构造统一落于 <root>/.studio/ 下且使用 path.join', () => {
    const root = join('D:', 'tmp', 'site-a');
    expect(studioDirPath(root)).toBe(join(root, STUDIO_DIR_NAME));
    expect(aiFocusFilePath(root)).toBe(join(root, STUDIO_DIR_NAME, AI_FOCUS_FILE_NAME));
    expect(aiPolicyFilePath(root)).toBe(join(root, STUDIO_DIR_NAME, AI_POLICY_FILE_NAME));
    expect(DEFAULT_AI_FOCUS_MAX_AGE_MS).toBe(2 * 60 * 60 * 1000);
  });

  it('readAiFocus / writeAiFocus / clearAiFocus 原子读写与容错', async () => {
    const root = await makeTempDir('ai-focus', created);

    expect(await readAiFocus(root)).toBeNull();

    const selection: AiFocusSelection = {
      version: 1,
      targetKind: 'block',
      pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
      blockInstanceId: '01JD8Q2W3X4Y5Z6A7B8C9DB101',
      label: '首页首屏',
      updatedAt: '2026-12-18T08:00:00.000Z',
    };
    const saved = await writeAiFocus(root, selection);
    expect(saved).toEqual(selection);
    expect((await stat(aiFocusFilePath(root))).isFile()).toBe(true);
    expect(await readAiFocus(root)).toEqual(selection);

    // 容忍 UTF-8 BOM
    const withBom = `\uFEFF${JSON.stringify(selection, null, 2)}`;
    await writeFile(aiFocusFilePath(root), withBom, 'utf8');
    expect(await readAiFocus(root)).toEqual(selection);

    // 损坏 JSON 返回 null
    await writeFile(aiFocusFilePath(root), '{ invalid', 'utf8');
    expect(await readAiFocus(root)).toBeNull();

    // 非法焦点对象拒绝写入
    await expect(
      writeAiFocus(root, { ...selection, targetKind: 'unknown' as AiFocusSelection['targetKind'] }),
    ).rejects.toThrow();

    // clearAiFocus 幂等删除
    await writeAiFocus(root, selection);
    expect(existsSync(aiFocusFilePath(root))).toBe(true);
    await clearAiFocus(root);
    expect(existsSync(aiFocusFilePath(root))).toBe(false);
    await clearAiFocus(root);
  });

  it('isAiFocusStale 严格按 2 小时阈值与自定义 staleAfterMs 判定', async () => {
    const baseTime = Date.parse('2026-12-18T10:00:00.000Z');
    const selection: AiFocusSelection = {
      version: 1,
      targetKind: 'page',
      pageId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
      updatedAt: new Date(baseTime).toISOString(),
    };

    expect(isAiFocusStale(null, baseTime + 10_000_000)).toBe(false);
    expect(isAiFocusStale(selection, baseTime + DEFAULT_AI_FOCUS_MAX_AGE_MS)).toBe(false);
    expect(isAiFocusStale(selection, baseTime + DEFAULT_AI_FOCUS_MAX_AGE_MS + 1)).toBe(true);

    // 写入磁盘后再读回验证自定义 staleAfterMs
    const root = await makeTempDir('ai-focus-stale', created);
    await mkdir(studioDirPath(root), { recursive: true });
    const custom = await writeAiFocus(root, {
      ...selection,
      staleAfterMs: 60_000,
    });
    expect(isAiFocusStale(custom, baseTime + 60_000)).toBe(false);
    expect(isAiFocusStale(custom, baseTime + 60_001)).toBe(true);
  });
});
