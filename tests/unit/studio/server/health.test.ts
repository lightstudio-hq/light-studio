import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildHealthPayload } from '../../../../apps/studio/src/server/health.js';

const EXPECTED_KEYS = [
  'appVersion',
  'locked',
  'memoryRssBytes',
  'projectInitialized',
  'runtimeMode',
  'startedAt',
  'version',
];

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'psb-health-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('buildHealthPayload', () => {
  it('未初始化自托管目录返回非敏感状态且 locked=false', async () => {
    const payload = await buildHealthPayload({
      version: '0.1.0',
      startedAt: '2026-12-19T00:00:00.000Z',
      runtimeMode: 'server',
      service: { appVersion: '0.0.0', root: null },
    });

    expect(Object.keys(payload).sort()).toEqual(EXPECTED_KEYS);
    expect(payload.version).toBe('0.1.0');
    expect(payload.appVersion).toBe('0.0.0');
    expect(payload.startedAt).toBe('2026-12-19T00:00:00.000Z');
    expect(payload.runtimeMode).toBe('server');
    expect(payload.projectInitialized).toBe(false);
    expect(payload.locked).toBe(false);
    expect(Number.isInteger(payload.memoryRssBytes)).toBe(true);
    expect(payload.memoryRssBytes).toBeGreaterThan(0);
  });

  it('已初始化无锁项目返回 projectInitialized=true 与 locked=false', async () => {
    const root = await makeTempDir();
    const payload = await buildHealthPayload({
      version: '0.1.0',
      startedAt: '2026-12-19T00:00:00.000Z',
      service: { appVersion: '0.0.0', root },
    });

    expect(payload.runtimeMode).toBe('desktop');
    expect(payload.projectInitialized).toBe(true);
    expect(payload.locked).toBe(false);
    expect(JSON.stringify(payload)).not.toContain(root);
  });

  it('持锁项目返回 locked=true 且不泄露锁持有者信息或路径', async () => {
    const root = await makeTempDir();
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        pid: process.pid,
        host: 'secret-workstation',
        startedAt: '2026-12-19T01:02:03.000Z',
        appVersion: '0.0.0',
        mode: 'session',
        sessionId: 'secret-session-token',
        task: 'secret-task-description',
        clientName: 'SecretAgent',
      }),
      'utf8',
    );

    const payload = await buildHealthPayload({
      version: '0.1.0',
      startedAt: '2026-12-19T00:00:00.000Z',
      runtimeMode: 'server',
      service: { appVersion: '0.0.0', root },
    });

    expect(Object.keys(payload).sort()).toEqual(EXPECTED_KEYS);
    expect(payload.locked).toBe(true);
    const serialized = JSON.stringify(payload);
    for (const secret of [
      root,
      'secret-workstation',
      'secret-session-token',
      'secret-task-description',
      'SecretAgent',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('损坏锁文件按 G2-14 视为 locked=true 且不改动磁盘文件', async () => {
    const root = await makeTempDir();
    await writeFile(join(root, '.lock'), '{not-valid-json', 'utf8');

    const payload = await buildHealthPayload({
      version: '0.1.0',
      startedAt: '2026-12-19T00:00:00.000Z',
      runtimeMode: 'server',
      service: { appVersion: '0.0.0', root },
    });

    expect(payload.locked).toBe(true);
    expect(JSON.stringify(payload)).not.toContain(root);
  });
});
