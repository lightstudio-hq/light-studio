/**
 * 外部 AI 协作状态追踪与 SSE 实时广播回归测试（F-04）。
 *
 * 验证：
 * 1. 外部写入/删除合法 `mode: 'session'` `.lock` 发出 `session.locked` / `session.released`，绝不发出 `file.changed`；
 * 2. 损坏的 `.lock`（如 `'x'`）既不发 `file.changed`，也不发 `session.locked`；
 * 3. 外部新增/更新 `.studio/ai-proposals/*.json` 发出 `proposal.created` / `proposal.resolved`；
 * 4. 外部新增/更新 `.studio/ai-prototypes/<id>/manifest.json` 发出 `state.changed`（`reason: 'prototype.changed'`）；
 * 5. `watch.ts` 的 `onCollabChange` 会旁路通知 `.lock` 与 `.studio/ai-*`，但不触发 `file.changed`。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CollabSyncTracker } from '../../../../apps/studio/src/server/collab-sync.js';
import type { StudioEvent } from '../../../../apps/studio/src/server/types.js';
import { EventHub } from '../../../../apps/studio/src/server/tasks.js';
import { ProjectWatcher } from '../../../../apps/studio/src/server/watch.js';
import {
  writeAiFocus,
  writeAiPolicy,
  writeProposal,
  writePrototypeFiles,
} from '../../../../packages/project-io/src/index.js';

const createdDirs: string[] = [];

async function makeTempRoot(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `psb-collab-sync-${prefix}-`));
  createdDirs.push(dir);
  await mkdir(join(dir, '.studio'), { recursive: true });
  return dir;
}

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

function captureHub(): { readonly hub: EventHub; readonly events: StudioEvent[] } {
  const hub = new EventHub();
  const events: StudioEvent[] = [];
  vi.spyOn(hub, 'broadcast').mockImplementation((event: StudioEvent) => {
    events.push(event);
  });
  return { hub, events };
}

describe('CollabSyncTracker 与旁路监听（F-04）', () => {
  it('外部写入与释放 session 锁广播 session.locked / session.released，损坏锁静默忽略', async () => {
    const root = await makeTempRoot('lock');
    const { hub, events } = captureHub();
    const tracker = new CollabSyncTracker({
      hub,
      now: () => new Date('2026-12-20T05:00:00.000Z'),
      debounceMs: 10,
    });
    await tracker.initialize(root);

    // 损坏文本 'x' 不应发出任何锁事件
    await writeFile(join(root, '.lock'), 'x', 'utf8');
    await tracker.syncNow();
    expect(events).toEqual([]);

    // 合法 session 锁 -> session.locked
    await writeFile(
      join(root, '.lock'),
      JSON.stringify({
        schemaVersion: 1,
        pid: process.pid,
        host: 'local',
        appVersion: '1.0.0',
        startedAt: '2026-12-20T05:00:00.000Z',
        mode: 'session',
        sessionId: 'sess-ext-01',
        clientName: 'External Agent',
        task: 'polish home',
      }),
      'utf8',
    );
    await tracker.syncNow();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'session.locked',
      sessionId: 'sess-ext-01',
      clientName: 'External Agent',
      task: 'polish home',
    });

    // 删除 .lock -> session.released
    await rm(join(root, '.lock'), { force: true });
    await tracker.syncNow();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      type: 'session.released',
      sessionId: 'sess-ext-01',
    });
    expect(events.some((e) => e.type === 'file.changed')).toBe(false);
    tracker.stop();
  });

  it('外部新增与完结提案、修改原型、焦点与安全档位分别广播对应 SSE 事件', async () => {
    const root = await makeTempRoot('entities');
    const { hub, events } = captureHub();
    const tracker = new CollabSyncTracker({
      hub,
      now: () => new Date('2026-12-20T05:00:00.000Z'),
      debounceMs: 10,
    });
    await tracker.initialize(root);

    const proposalId = 'prop-sync-01';
    const baseProposal = {
      version: 1 as const,
      id: proposalId,
      title: '测试外部提案',
      status: 'pending' as const,
      safetyTier: 'staging' as const,
      baseRevision: 'rev-1',
      createdAt: '2026-12-20T05:00:00.000Z',
      updatedAt: '2026-12-20T05:00:00.000Z',
      items: [
        {
          id: 'item-1',
          title: '改动 1',
          operation: 'update-site-theme' as const,
          targetKind: 'project' as const,
          targetId: 'project.json',
          risk: 'low' as const,
        },
      ],
    };
    const writtenPending = await writeProposal(root, baseProposal);
    expect(writtenPending.ok).toBe(true);
    await tracker.syncNow();
    expect(events.at(-1)).toMatchObject({
      type: 'proposal.created',
      proposalId,
      title: '测试外部提案',
      itemCount: 1,
    });

    await writeProposal(root, {
      ...baseProposal,
      status: 'applied',
      updatedAt: '2026-12-20T05:01:00.000Z',
    });
    await tracker.syncNow();
    expect(events.at(-1)).toMatchObject({
      type: 'proposal.resolved',
      proposalId,
      status: 'applied',
    });

    await writePrototypeFiles(root, 'proto-sync-01', {
      manifest: {
        version: 1,
        id: 'proto-sync-01',
        title: '外部原型',
        targetPageKinds: ['home'],
        status: 'draft',
        createdAt: '2026-12-20T05:00:00.000Z',
        updatedAt: '2026-12-20T05:02:00.000Z',
      },
      files: {
        'fragment.html': '<section>hello</section>',
        'style.css': '',
      },
    });
    await tracker.syncNow();
    expect(events.at(-1)).toMatchObject({
      type: 'state.changed',
      reason: 'prototype.changed',
      id: 'proto-sync-01',
      path: '.studio/ai-prototypes/proto-sync-01',
    });

    await writeAiFocus(root, {
      version: 1,
      targetKind: 'page',
      pageId: 'home',
      updatedAt: '2026-12-20T05:03:00.000Z',
    });
    await tracker.syncNow();
    expect(events.at(-1)).toMatchObject({
      type: 'state.changed',
      reason: 'focus.changed',
      path: '.studio/ai-focus.json',
    });

    await writeAiPolicy(root, 'staging', () => new Date('2026-12-20T05:04:00.000Z'));
    await tracker.syncNow();
    expect(events.at(-1)).toMatchObject({
      type: 'state.changed',
      reason: 'policy.changed',
      path: '.studio/ai-policy.json',
    });

    expect(events.some((e) => e.type === 'file.changed')).toBe(false);
    tracker.stop();
  });

  it('ProjectWatcher 旁路通知协作路径但不触发 file.changed', async () => {
    const root = await makeTempRoot('watcher-bypass');
    const onChange = vi.fn();
    const onCollabChange = vi.fn();
    const watcher = new ProjectWatcher(onChange, Date.now, onCollabChange);
    watcher.start(root);
    try {
      await writeFile(join(root, '.lock'), 'x', 'utf8');
      await mkdir(join(root, '.studio', 'ai-proposals'), { recursive: true });
      await writeFile(join(root, '.studio', 'ai-proposals', 'p1.json'), '{}', 'utf8');
      const deadline = Date.now() + 4_000;
      while (onCollabChange.mock.calls.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(onCollabChange).toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      watcher.stop();
    }
  });
});
