import { availableParallelism } from 'node:os';

import { abortedError } from './errors.js';

/**
 * 进程内并发闸门。
 *
 * 契约（docs/architecture/packages.md §5.3）把「worker 池抽象」划给 media：调用方只看到
 * `run` / `drain`，不关心后面是子进程还是线程。当前实现是进程内信号量（sharp 自己会把
 * 解码/编码放进 libuv 线程池），够用且不引入额外进程；真正的 worker_threads /
 * utilityProcess 双实现等到需要隔离崩溃或限内存时再替换，接口保持不变。
 */
export interface MediaWorkerPool {
  /** 并发上限。 */
  readonly concurrency: number;
  /** 排队执行一个编码任务；排队期间可被 signal 取消。 */
  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  /** 等所有已排队/执行中的任务结束（不取消它们）。 */
  drain(): Promise<void>;
}

const MIN_MEDIA_CONCURRENCY = 1;
const MAX_MEDIA_CONCURRENCY = 8;

/**
 * 默认并发：优先读取环境变量 `PSB_MEDIA_CONCURRENCY`（仅接受严格整数文本，钳位到 `[1, 8]`）；
 * 未设置或非法值安全回退 `min(4, 至少 1 的可用核数减一)`，给主线程留一个核。
 */
export function defaultConcurrency(
  rawEnv: string | undefined = process.env['PSB_MEDIA_CONCURRENCY'],
): number {
  if (rawEnv !== undefined) {
    const trimmed = rawEnv.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) {
        return Math.min(MAX_MEDIA_CONCURRENCY, Math.max(MIN_MEDIA_CONCURRENCY, parsed));
      }
    }
  }
  return Math.min(4, Math.max(1, availableParallelism() - 1));
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

class SemaphorePool implements MediaWorkerPool {
  readonly concurrency: number;
  private active = 0;
  private readonly waiters: (() => void)[] = [];
  private readonly idleWaiters: (() => void)[] = [];

  constructor(concurrency: number) {
    this.concurrency = concurrency;
  }

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (isAborted(signal)) {
      throw abortedError();
    }
    await this.acquire(signal);
    try {
      if (isAborted(signal)) {
        throw abortedError();
      }
      return await task();
    } finally {
      this.release();
    }
  }

  async drain(): Promise<void> {
    if (this.active === 0 && this.waiters.length === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (this.active < this.concurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const entry = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = (): void => {
        const index = this.waiters.indexOf(entry);
        if (index >= 0) {
          this.waiters.splice(index, 1);
        }
        reject(abortedError());
      };
      this.waiters.push(entry);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next !== undefined) {
      // 名额直接转给下一个排队者，active 保持不变；若先减后加，新进入者会在
      // resolve 的微任务空档里看到空位并重复占位，导致并发超限。
      next();
      return;
    }
    this.active -= 1;
    if (this.active === 0) {
      for (const resolve of this.idleWaiters.splice(0)) {
        resolve();
      }
    }
  }
}

/**
 * 创建进程内并发池。
 *
 * `concurrency` 必须是正整数；默认 `min(4, cores - 1)`。池不持有文件句柄，
 * 空闲后无需显式销毁，`drain()` 只用于等待排空。
 */
export function createWorkerPool(options: { concurrency?: number } = {}): MediaWorkerPool {
  const concurrency = options.concurrency ?? defaultConcurrency();
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new TypeError(`concurrency 必须是正整数：${concurrency}`);
  }
  return new SemaphorePool(concurrency);
}
