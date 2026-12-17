/**
 * Git 串行队列（ARCHITECTURE.md §11.4）——纯内存，无 I/O。
 *
 * 契约要证明的不是「跑得快」，而是**同一个项目上永远只有一个 git 子进程**；
 * 撞到 `index.lock` 再重试是禁止的做法，所以这里必须证明「根本不并发」。
 */

import { describe, expect, it } from 'vitest';

import { createGitQueue } from '../../../packages/git-service/src/index.js';

/** 记录最大并发数的最小探针。 */
function createProbe(): {
  enter: (label: string) => Promise<void>;
  exit: () => void;
  readonly order: string[];
  readonly maxInFlight: number;
} {
  const order: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  return {
    order,
    get maxInFlight(): number {
      return maxInFlight;
    },
    enter: async (label: string): Promise<void> => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(label);
      // 让出一次事件循环：真有并发的话，这里足够让第二个任务挤进来。
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    },
    exit: (): void => {
      inFlight -= 1;
    },
  };
}

describe('createGitQueue', () => {
  it('同一 key 串行：三个任务按提交顺序执行，同一时刻只有一个在跑', async () => {
    const queue = createGitQueue();
    const probe = createProbe();

    const task = (label: string) => async (): Promise<string> => {
      await probe.enter(label);
      probe.exit();
      return label;
    };

    const results = await Promise.all([
      queue.run('project-a', task('first')),
      queue.run('project-a', task('second')),
      queue.run('project-a', task('third')),
    ]);

    expect(results).toEqual(['first', 'second', 'third']);
    expect(probe.order).toEqual(['first', 'second', 'third']);
    expect(probe.maxInFlight).toBe(1);
  });

  it('不同 key 并行：两个项目的 git 互不影响', async () => {
    const queue = createGitQueue();
    const probe = createProbe();

    const task = (label: string) => async (): Promise<string> => {
      await probe.enter(label);
      probe.exit();
      return label;
    };

    await Promise.all([queue.run('project-a', task('a')), queue.run('project-b', task('b'))]);

    expect(probe.maxInFlight).toBe(2);
  });

  it('前一个任务失败不阻塞后一个，且失败原样传到调用方', async () => {
    const queue = createGitQueue();

    const failing = queue.run('project-a', () => Promise.reject(new Error('boom')));
    const following = queue.run('project-a', () => Promise.resolve('after'));

    await expect(failing).rejects.toThrow('boom');
    await expect(following).resolves.toBe('after');
  });

  it('任务全部结束后队列清空（不会随项目数无界增长）', async () => {
    const queue = createGitQueue();

    await queue.run('project-a', () => Promise.resolve(1));
    await queue.run('project-b', () => Promise.resolve(2));
    // 清理挂在 microtask 上，让出一轮再断言。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(queue.pendingKeys()).toEqual([]);
  });

  it('任务失败结束后同样会清空队列，且不触发未处理拒绝', async () => {
    const queue = createGitQueue();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      await expect(queue.run('project-a', () => Promise.reject(new Error('boom')))).rejects.toThrow(
        'boom',
      );
      // 清理挂在 microtask 上，让出一轮再断言。
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      expect(queue.pendingKeys()).toEqual([]);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
