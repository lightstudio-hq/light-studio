/**
 * Git 串行队列（ARCHITECTURE.md §11.4）。
 *
 * 同一项目在同一时刻只允许一个 git 子进程：两个 `git add` 交错会让索引处于半成品状态，
 * 两个 `git commit` 交错会撞上 `.git/index.lock`。契约明确说 **`index.lock` 冲突不是重试
 * 信号**——重试只是把竞态往后推，所以这里做的是「根本不并发」，而不是「撞了再退避」。
 *
 * 队列按 key（项目根）分道：不同项目的 git 互不影响，各自串行。
 */

export interface GitQueue {
  /** 串行执行：同一个 key 上的任务按提交顺序一个一个跑；不同 key 并行。 */
  run<T>(key: string, task: () => Promise<T>): Promise<T>;
  /** 当前还有多少条队列非空（测试与诊断用）。 */
  pendingKeys(): string[];
}

/**
 * 创建一个进程内串行化的 git 队列。
 *
 * 同一 key（项目根路径）上的任务按提交顺序串行执行；不同 key 之间可以并行。
 * 前一个任务的成功或失败都不会阻塞后一个任务。队尾 promise 永不 reject，
 * 防止未处理的 rejection 警告。
 *
 * 注意：这是**同进程**串行化。跨进程互斥靠 `.git/index.lock` 与项目 `.lock`
 * （project-io 的 `withProjectLock`），本模块不假装能解决跨进程竞态。
 */
export function createGitQueue(): GitQueue {
  const tails = new Map<string, Promise<unknown>>();

  function run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = tails.get(key) ?? Promise.resolve();
    // 前一个任务失败不能卡住后一个：成功与失败两条分支都接同一个 task。
    const started = previous.then(task, task);
    // 队尾永远是一条「不会 reject」的 promise，避免未处理的拒绝。
    const tail = started.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    // 队尾还是自己时才清理，防止 Map 随项目数无界增长。
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return started;
  }

  return {
    run,
    pendingKeys: (): string[] => [...tails.keys()],
  };
}
