/**
 * 远程 Streamable HTTP `/api/mcp` 会话存储（内存态，严格不触碰磁盘 `.lock`）。
 *
 * - 支持 `Mcp-Session-Id` 显式绑定与跨令牌严格隔离（令牌 B 无法复用令牌 A 的会话）；
 * - 兼容未携带 `Mcp-Session-Id` 的无状态客户端与旧测试（按 `tokenId` 复用默认会话实例）；
 * - 有界容量（最多 64 个活跃会话，超出按最久未使用淘汰）与 2 小时闲置内存清理；
 * - 令牌吊销或服务关闭时仅释放内存会话对象，严禁删除 `.lock`（红线 7）。
 */

import { randomBytes } from 'node:crypto';

import type { McpServerInstance } from '@psb/skill-cli';

export const MAX_REMOTE_MCP_SESSIONS = 64;
export const REMOTE_MCP_SESSION_IDLE_TTL_MS = 2 * 60 * 60 * 1000;

export interface RemoteMcpSessionEntry {
  readonly mcpSessionId: string;
  readonly tokenId: string;
  readonly server: McpServerInstance;
  readonly createdAtMs: number;
  lastUsedAtMs: number;
}

export class RemoteMcpSessionStore {
  private readonly sessions = new Map<string, RemoteMcpSessionEntry>();
  private readonly defaultSessionIdByToken = new Map<string, string>();
  private readonly sessionOwnership = new Map<string, string>();
  private writeActive = false;
  private generation = 0;
  private readonly writeWaiters: Array<{
    readonly resolve: () => void;
    readonly reject: (error: Error) => void;
  }> = [];
  private unlockGate: { readonly promise: Promise<void>; readonly resolve: () => void } | null =
    null;

  constructor(
    private readonly maxSessions = MAX_REMOTE_MCP_SESSIONS,
    private readonly idleTtlMs = REMOTE_MCP_SESSION_IDLE_TTL_MS,
  ) {}

  hasInFlightWrites(): boolean {
    return this.writeActive || this.writeWaiters.length > 0 || this.unlockGate !== null;
  }

  private makeWriteRelease(expectedGeneration: number): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (this.generation !== expectedGeneration) {
        return;
      }
      const next = this.writeWaiters.shift();
      if (next !== undefined) {
        // 接力交棒：保持 writeActive=true，避免新请求或 unlock 在微任务缝隙插队
        next.resolve();
        return;
      }
      this.writeActive = false;
    };
  }

  async acquireWriteSlot(): Promise<() => void> {
    const expectedGeneration = this.generation;
    while (this.unlockGate !== null) {
      await this.unlockGate.promise;
      if (this.generation !== expectedGeneration) {
        throw new Error('RemoteMcpSessionStore cleared');
      }
    }
    if (!this.writeActive) {
      this.writeActive = true;
      return this.makeWriteRelease(expectedGeneration);
    }
    await new Promise<void>((resolve, reject) => {
      this.writeWaiters.push({ resolve, reject });
    });
    if (this.generation !== expectedGeneration) {
      throw new Error('RemoteMcpSessionStore cleared');
    }
    return this.makeWriteRelease(expectedGeneration);
  }

  tryBeginUnlock(): (() => void) | null {
    if (this.writeActive || this.writeWaiters.length > 0 || this.unlockGate !== null) {
      return null;
    }
    let resolveGate!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveGate = resolve;
    });
    const gate = { promise, resolve: resolveGate };
    this.unlockGate = gate;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (this.unlockGate === gate) {
        this.unlockGate = null;
      }
      gate.resolve();
    };
  }

  bindCollabSession(collabSessionId: string, tokenId: string): void {
    this.sessionOwnership.set(collabSessionId, tokenId);
  }

  ownsCollabSession(collabSessionId: string, tokenId: string): boolean {
    const owner = this.sessionOwnership.get(collabSessionId);
    return owner === undefined ? false : owner === tokenId;
  }

  releaseCollabSession(collabSessionId: string): void {
    this.sessionOwnership.delete(collabSessionId);
  }

  invalidateCollabSession(collabSessionId: string): number {
    this.sessionOwnership.delete(collabSessionId);
    let removed = 0;
    for (const [id, entry] of [...this.sessions.entries()]) {
      if (entry.server.getBoundSessionId() === collabSessionId) {
        entry.server.clearBoundSessionId(collabSessionId);
        this.deleteSessionEntry(id, entry.tokenId);
        removed += 1;
      }
    }
    return removed;
  }

  pruneExpired(nowMs: number): void {
    for (const [id, entry] of this.sessions) {
      if (nowMs - entry.lastUsedAtMs >= this.idleTtlMs) {
        this.deleteSessionEntry(id, entry.tokenId);
      }
    }
  }

  createSession(
    tokenId: string,
    factory: () => McpServerInstance,
    nowMs: number,
  ): RemoteMcpSessionEntry {
    this.pruneExpired(nowMs);
    this.evictIfFull();
    const mcpSessionId = randomBytes(16).toString('hex');
    const entry: RemoteMcpSessionEntry = {
      mcpSessionId,
      tokenId,
      server: factory(),
      createdAtMs: nowMs,
      lastUsedAtMs: nowMs,
    };
    this.sessions.set(mcpSessionId, entry);
    this.defaultSessionIdByToken.set(tokenId, mcpSessionId);
    return entry;
  }

  resolveSession(
    tokenId: string,
    requestedSessionId: string | undefined,
    factory: () => McpServerInstance,
    nowMs: number,
  ):
    | { readonly ok: true; readonly entry: RemoteMcpSessionEntry }
    | { readonly ok: false; readonly reason: 'invalid-session' } {
    this.pruneExpired(nowMs);
    if (requestedSessionId !== undefined) {
      const entry = this.sessions.get(requestedSessionId);
      if (entry === undefined || entry.tokenId !== tokenId) {
        return { ok: false, reason: 'invalid-session' };
      }
      entry.lastUsedAtMs = nowMs;
      return { ok: true, entry };
    }
    const defaultId = this.defaultSessionIdByToken.get(tokenId);
    if (defaultId !== undefined) {
      const entry = this.sessions.get(defaultId);
      if (entry !== undefined && entry.tokenId === tokenId) {
        entry.lastUsedAtMs = nowMs;
        return { ok: true, entry };
      }
      this.defaultSessionIdByToken.delete(tokenId);
    }
    return { ok: true, entry: this.createSession(tokenId, factory, nowMs) };
  }

  deleteSession(tokenId: string, mcpSessionId: string): boolean {
    const entry = this.sessions.get(mcpSessionId);
    if (entry === undefined || entry.tokenId !== tokenId) {
      return false;
    }
    this.deleteSessionEntry(mcpSessionId, tokenId);
    return true;
  }

  revokeToken(tokenId: string): void {
    for (const [id, entry] of [...this.sessions.entries()]) {
      if (entry.tokenId === tokenId) {
        this.sessions.delete(id);
      }
    }
    this.defaultSessionIdByToken.delete(tokenId);
    for (const [collabId, owner] of [...this.sessionOwnership.entries()]) {
      if (owner === tokenId) {
        this.sessionOwnership.delete(collabId);
      }
    }
  }

  /** 仅清空已建立的 MCP 会话缓存（如整站备份恢复后），绝不动在途写队列与解锁门控。 */
  clearSessions(): void {
    for (const entry of this.sessions.values()) {
      entry.server.clearBoundSessionId();
    }
    this.sessions.clear();
    this.defaultSessionIdByToken.clear();
    this.sessionOwnership.clear();
  }

  clear(): void {
    this.generation += 1;
    this.sessions.clear();
    this.defaultSessionIdByToken.clear();
    this.sessionOwnership.clear();
    this.writeActive = false;
    const waiters = this.writeWaiters.splice(0);
    const clearedError = new Error('RemoteMcpSessionStore cleared');
    for (const waiter of waiters) {
      waiter.reject(clearedError);
    }
    if (this.unlockGate !== null) {
      const gate = this.unlockGate;
      this.unlockGate = null;
      gate.resolve();
    }
  }

  private evictIfFull(): void {
    while (this.sessions.size >= this.maxSessions) {
      let oldestId: string | undefined;
      let oldestUsed = Infinity;
      let oldestToken = '';
      for (const [id, entry] of this.sessions) {
        if (entry.lastUsedAtMs < oldestUsed) {
          oldestUsed = entry.lastUsedAtMs;
          oldestId = id;
          oldestToken = entry.tokenId;
        }
      }
      if (oldestId === undefined) {
        break;
      }
      this.deleteSessionEntry(oldestId, oldestToken);
    }
  }

  private deleteSessionEntry(mcpSessionId: string, tokenId: string): void {
    this.sessions.delete(mcpSessionId);
    if (this.defaultSessionIdByToken.get(tokenId) === mcpSessionId) {
      this.defaultSessionIdByToken.delete(tokenId);
    }
  }
}

const storesByService = new WeakMap<object, RemoteMcpSessionStore>();

export function getRemoteMcpSessionStore(service: object): RemoteMcpSessionStore {
  let store = storesByService.get(service);
  if (store === undefined) {
    store = new RemoteMcpSessionStore();
    storesByService.set(service, store);
  }
  return store;
}
