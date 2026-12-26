/**
 * 外部 AI 协作状态变化追踪与 SSE 实时广播器（F-04）。
 *
 * - 只旁路读取 `.lock`、`.studio/ai-proposals/`、`.studio/ai-prototypes/`、
 *   `.studio/ai-focus.json`、`.studio/ai-policy.json`，并对比内存基线发出精确的
 *   `session.locked` / `session.released` / `proposal.created` / `proposal.resolved` / `state.changed`；
 * - 绝不发出 `file.changed`，完全兼容 `watch.test.ts` 对 `.lock` 与 `.studio/**` 的忽略约定；
 * - 仅识别可解析的 `mode === 'session'` 锁（忽略 `'x'` 等损坏文本）；
 * - 工作台自身写路由在主动广播后调用 `refreshBaseline()`，避免重复推送相同事件。
 */

import {
  listProposals,
  listPrototypes,
  readAiFocus,
  readAiPolicy,
  readLockInfo,
  type ProposalRecord,
} from '@psb/project-io';

import type { EventHub } from './tasks.js';

interface ActiveSessionLockBaseline {
  readonly sessionId: string;
  readonly clientName?: string;
  readonly startedAt: string;
  readonly task?: string;
  readonly transport?: 'local' | 'remote-http';
}

interface ProposalBaseline {
  readonly status: ProposalRecord['status'];
  readonly updatedAt: string;
  readonly title: string;
  readonly itemCount: number;
}

export type CollabSyncScope = 'lock' | 'proposals' | 'prototypes' | 'focus' | 'policy';

interface CollabSnapshot {
  readonly activeSessionLock: ActiveSessionLockBaseline | null;
  readonly proposals: ReadonlyMap<string, ProposalBaseline>;
  readonly prototypes: ReadonlyMap<string, string>;
  readonly focusUpdatedAt: string | null;
  readonly policyTier: string | null;
}

function emptySnapshot(): CollabSnapshot {
  return {
    activeSessionLock: null,
    proposals: new Map(),
    prototypes: new Map(),
    focusUpdatedAt: null,
    policyTier: null,
  };
}

export interface CollabSyncTrackerOptions {
  readonly hub: EventHub;
  readonly now?: () => Date;
  readonly debounceMs?: number;
}

export class CollabSyncTracker {
  private readonly hub: EventHub;
  private readonly now: () => Date;
  private readonly debounceMs: number;
  private root: string | null = null;
  private baseline: CollabSnapshot = emptySnapshot();
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: CollabSyncTrackerOptions) {
    this.hub = options.hub;
    this.now = options.now ?? (() => new Date());
    this.debounceMs = options.debounceMs ?? 120;
  }

  initialize(root: string): Promise<void> {
    this.clearTimer();
    this.root = root;
    return this.enqueue(async () => {
      if (this.root !== root) {
        return;
      }
      this.baseline = await this.captureSnapshot(root);
    });
  }

  refreshBaseline(scopes?: readonly CollabSyncScope[]): Promise<void> {
    const activeRoot = this.root;
    if (activeRoot === null) {
      return Promise.resolve();
    }
    const scopeSet = scopes === undefined ? null : new Set<CollabSyncScope>(scopes);
    return this.enqueue(async () => {
      if (this.root !== activeRoot) {
        return;
      }
      if (scopeSet === null) {
        this.baseline = await this.captureSnapshot(activeRoot);
        return;
      }
      const next = await this.captureSnapshot(activeRoot, scopeSet);
      this.baseline = {
        activeSessionLock: scopeSet.has('lock')
          ? next.activeSessionLock
          : this.baseline.activeSessionLock,
        proposals: scopeSet.has('proposals') ? next.proposals : this.baseline.proposals,
        prototypes: scopeSet.has('prototypes') ? next.prototypes : this.baseline.prototypes,
        focusUpdatedAt: scopeSet.has('focus') ? next.focusUpdatedAt : this.baseline.focusUpdatedAt,
        policyTier: scopeSet.has('policy') ? next.policyTier : this.baseline.policyTier,
      };
    });
  }

  scheduleSync(): void {
    if (this.root === null) {
      return;
    }
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, this.debounceMs);
    this.timer.unref();
  }

  syncNow(): Promise<void> {
    const activeRoot = this.root;
    if (activeRoot === null) {
      return Promise.resolve();
    }
    this.clearTimer();
    return this.enqueue(async () => {
      if (this.root !== activeRoot) {
        return;
      }
      const next = await this.captureSnapshot(activeRoot);
      this.diffAndBroadcast(this.baseline, next);
      this.baseline = next;
    });
  }

  stop(): void {
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async captureSnapshot(
    root: string,
    scopeSet: ReadonlySet<CollabSyncScope> | null = null,
  ): Promise<CollabSnapshot> {
    const read = (scope: CollabSyncScope): boolean => scopeSet === null || scopeSet.has(scope);
    const [lockRes, proposalsRes, prototypesRes, focusRes, policyRes] = await Promise.all([
      read('lock') ? readLockInfo(root).catch(() => null) : Promise.resolve(null),
      read('proposals') ? listProposals(root).catch(() => null) : Promise.resolve(null),
      read('prototypes') ? listPrototypes(root).catch(() => null) : Promise.resolve(null),
      read('focus') ? readAiFocus(root).catch(() => null) : Promise.resolve(null),
      read('policy') ? readAiPolicy(root, this.now).catch(() => null) : Promise.resolve(null),
    ]);

    let activeSessionLock: ActiveSessionLockBaseline | null = null;
    if (
      lockRes !== null &&
      lockRes.ok &&
      lockRes.value !== null &&
      lockRes.value.mode === 'session'
    ) {
      const lock = lockRes.value;
      activeSessionLock = {
        sessionId: lock.sessionId ?? '',
        ...(lock.clientName === undefined ? {} : { clientName: lock.clientName }),
        startedAt: lock.startedAt,
        ...(lock.task === undefined ? {} : { task: lock.task }),
        ...(lock.transport === undefined ? {} : { transport: lock.transport }),
      };
    }

    const proposals = new Map<string, ProposalBaseline>();
    if (proposalsRes !== null && proposalsRes.ok) {
      for (const item of proposalsRes.value) {
        proposals.set(item.id, {
          status: item.status,
          updatedAt: item.updatedAt,
          title: item.title,
          itemCount: item.items.length,
        });
      }
    }

    const prototypes = new Map<string, string>();
    if (prototypesRes !== null) {
      for (const proto of prototypesRes) {
        prototypes.set(proto.id, proto.updatedAt);
      }
    }

    const focusUpdatedAt = focusRes?.updatedAt ?? null;
    const policyTier = policyRes !== null && policyRes.ok ? policyRes.value.safetyTier : null;

    return {
      activeSessionLock,
      proposals,
      prototypes,
      focusUpdatedAt,
      policyTier,
    };
  }

  private diffAndBroadcast(prev: CollabSnapshot, next: CollabSnapshot): void {
    // 1. 会话锁状态变化
    if (prev.activeSessionLock === null && next.activeSessionLock !== null) {
      this.hub.broadcast({
        type: 'session.locked',
        sessionId: next.activeSessionLock.sessionId,
        ...(next.activeSessionLock.clientName === undefined
          ? {}
          : { clientName: next.activeSessionLock.clientName }),
        startedAt: next.activeSessionLock.startedAt,
        ...(next.activeSessionLock.task === undefined ? {} : { task: next.activeSessionLock.task }),
        ...(next.activeSessionLock.transport === undefined
          ? {}
          : { transport: next.activeSessionLock.transport }),
      });
    } else if (prev.activeSessionLock !== null && next.activeSessionLock === null) {
      this.hub.broadcast({
        type: 'session.released',
        sessionId: prev.activeSessionLock.sessionId,
        releasedAt: this.now().toISOString(),
      });
    } else if (
      prev.activeSessionLock !== null &&
      next.activeSessionLock !== null &&
      prev.activeSessionLock.sessionId !== next.activeSessionLock.sessionId
    ) {
      this.hub.broadcast({
        type: 'session.locked',
        sessionId: next.activeSessionLock.sessionId,
        ...(next.activeSessionLock.clientName === undefined
          ? {}
          : { clientName: next.activeSessionLock.clientName }),
        startedAt: next.activeSessionLock.startedAt,
        ...(next.activeSessionLock.task === undefined ? {} : { task: next.activeSessionLock.task }),
        ...(next.activeSessionLock.transport === undefined
          ? {}
          : { transport: next.activeSessionLock.transport }),
      });
    }

    // 2. 暂存提案新增与状态流转
    for (const [id, curr] of next.proposals) {
      const prior = prev.proposals.get(id);
      if (prior === undefined) {
        if (curr.status === 'pending' || curr.status === 'partially-applied') {
          this.hub.broadcast({
            type: 'proposal.created',
            proposalId: id,
            title: curr.title,
            itemCount: curr.itemCount,
          });
        } else {
          this.hub.broadcast({
            type: 'proposal.resolved',
            proposalId: id,
            status: curr.status,
          });
        }
      } else if (prior.status !== curr.status) {
        if (
          curr.status === 'applied' ||
          curr.status === 'partially-applied' ||
          curr.status === 'discarded'
        ) {
          this.hub.broadcast({
            type: 'proposal.resolved',
            proposalId: id,
            status: curr.status,
          });
        } else {
          this.hub.broadcast({
            type: 'proposal.created',
            proposalId: id,
            title: curr.title,
            itemCount: curr.itemCount,
          });
        }
      }
    }
    for (const id of prev.proposals.keys()) {
      if (!next.proposals.has(id)) {
        this.hub.broadcast({
          type: 'proposal.resolved',
          proposalId: id,
          status: 'discarded',
        });
      }
    }

    // 3. 原型草稿新增、更新、删除
    const protoIds = new Set<string>([...prev.prototypes.keys(), ...next.prototypes.keys()]);
    for (const id of protoIds) {
      if (prev.prototypes.get(id) !== next.prototypes.get(id)) {
        this.hub.broadcast({
          type: 'state.changed',
          reason: 'prototype.changed',
          id,
          path: `.studio/ai-prototypes/${id}`,
        });
      }
    }

    // 4. 协作焦点与安全策略变化
    if (prev.focusUpdatedAt !== next.focusUpdatedAt) {
      this.hub.broadcast({
        type: 'state.changed',
        reason: 'focus.changed',
        path: '.studio/ai-focus.json',
      });
    }
    if (prev.policyTier !== next.policyTier) {
      this.hub.broadcast({
        type: 'state.changed',
        reason: 'policy.changed',
        path: '.studio/ai-policy.json',
      });
    }
  }
}
