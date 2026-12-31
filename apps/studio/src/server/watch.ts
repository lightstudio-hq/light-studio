/**
 * 项目文件的监听（studio-http.md §4 的 `file.changed`：外部编辑器改了项目文件，防抖后发）。
 *
 * 四条自限：
 * 1. **尽力而为**：`fs.watch` 在各平台行为不一致（Windows 支持 recursive，出错就静默
 *    退化为没有监听），监听不可用不能影响服务本身的可用性；
 * 2. **不监听自己的写**：保存/构建刚写过的路径在窗口内抑制（`suppress`）。判定锚定**事件
 *    到达时刻**（`enqueue` 记 `arrivedAt`），防抖到期时按「到达 + 防抖」与窗口比较，而非回调
 *    真正跑起来的墙钟：Windows 上 watcher 回调可能与写完成回调同轮触发且顺序不定（登记可能
 *    晚于到达），高负载下防抖回调又可能被拖到窗口之外，用墙钟会让自己的写漏出去；锚定到达
 *    时刻两种情形都拦得住，且不改变窗口外外部编辑照常广播的保证；
 * 3. **只报文件**：Windows 会把「目录内文件变化」报成目录自身的事件（`content/works`），
 *    到期时 `stat` 一把，是目录就丢；抑制时也把父目录一并登记，自己的写两路都不漏；
 * 4. **只关心项目输入**：`dist/`、`.git/`、`.studio/`、`node_modules/`（含目录自身）
 *    与 `.lock`、原子写的 `.tmp` 中转文件不进事件。
 *
 * 防抖：同一文件在窗口内的连续改动只发一条；路径一律转成 POSIX 相对路径给界面。
 */

import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const IGNORED_ROOTS = [
  'dist',
  '.git',
  '.studio',
  '.txn',
  '.trash',
  'exports',
  '.preview',
  'assets/public',
  'node_modules',
] as const;
const IGNORED_FILES = new Set(['.lock']);
export const WATCH_DEBOUNCE_MS = 300;
const DEBOUNCE_MS = WATCH_DEBOUNCE_MS;
/** 自己刚写过的路径，在这段时间内不再广播（毫秒）。 */
const SELF_WRITE_WINDOW_MS = 1_500;
const SELF_WRITTEN_PRUNE_THRESHOLD = 128;

export class ProjectWatcher {
  private watcher: FSWatcher | null = null;
  private root = '';
  private stopped = true;
  private generation = 0;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly selfWritten = new Map<string, number>();

  constructor(
    private readonly onChange: (path: string) => void,
    private readonly now: () => number = Date.now,
    private readonly onCollabChange?: (path: string) => void,
    private readonly onAuthChange?: () => void,
  ) {}

  start(root: string): void {
    this.stop();
    this.root = root;
    this.stopped = false;
    this.generation += 1;
    try {
      this.watcher = watch(root, { recursive: true }, (_event, filename) => {
        this.enqueue(filename);
      });
      // 监听坏了就当没有：静默吞掉错误，不重试、不让进程崩。
      this.watcher.on('error', () => {});
    } catch {
      this.watcher = null;
    }
  }

  /** 本服务刚写过的文件（相对项目根、POSIX 分隔）：窗口期内不再广播；父目录一并压住。 */
  suppress(paths: readonly string[]): void {
    const currentNow = this.now();
    this.pruneExpiredSelfWritten(currentNow);
    const expiry = currentNow + SELF_WRITE_WINDOW_MS;
    for (const rawPath of paths) {
      const path = normalizeRelativeWatchPath(rawPath);
      if (path.length === 0) {
        continue;
      }
      this.selfWritten.set(path, expiry);
      let parent = dirname(path);
      while (parent.length > 0 && parent !== '.' && parent !== '/') {
        this.selfWritten.set(parent, expiry);
        const upper = dirname(parent);
        if (upper === parent) {
          break;
        }
        parent = upper;
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.generation += 1;
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.selfWritten.clear();
    this.watcher?.close();
    this.watcher = null;
    this.root = '';
  }

  private pruneExpiredSelfWritten(nowMs: number): void {
    if (this.selfWritten.size < SELF_WRITTEN_PRUNE_THRESHOLD) {
      return;
    }
    for (const [key, expiry] of this.selfWritten.entries()) {
      if (expiry <= nowMs) {
        this.selfWritten.delete(key);
      }
    }
  }

  private enqueue(filename: string | null): void {
    if (this.stopped || filename === null || filename.length === 0) {
      return;
    }
    const relative = normalizeRelativeWatchPath(filename);
    if (isAuthWatchedPath(relative)) {
      this.onAuthChange?.();
    }
    if (isCollabWatchedPath(relative)) {
      this.onCollabChange?.(relative);
    }
    if (isIgnored(relative)) {
      return;
    }

    // 锚定事件到达时刻：防抖回调可能被负载拖到抑制窗口之外才执行，到期判定要用到达时刻
    // 推算的名义到期点，而不是回调真正跑起来的墙钟（见 emitIfFresh）。
    const arrivedAt = this.now();
    const generation = this.generation;
    const pending = this.timers.get(relative);
    if (pending !== undefined) {
      clearTimeout(pending);
    }
    const timer = setTimeout(() => {
      this.timers.delete(relative);
      void this.emitIfFresh(relative, arrivedAt, generation);
    }, DEBOUNCE_MS);
    timer.unref();
    this.timers.set(relative, timer);
  }

  /**
   * 防抖到期后的三道复检（事件到达与真正广播之间隔了一个防抖窗口，世界可能变了）：
   * 1. 自己刚写过——按事件到达时刻锚定判定（登记可能晚于到达，回调可能被负载拖晚，
   *    见文件头第 2 条）；
   * 2. 目录自身的事件（Windows 报「目录内变化」时的噪声）；
   * 3. 文件已经被删（防抖窗口内被清理的中转文件）——读不到就不广播。
   */
  private async emitIfFresh(
    relative: string,
    arrivedAt: number,
    generation: number,
  ): Promise<void> {
    if (this.stopped || this.generation !== generation) {
      return;
    }
    const expiry = this.selfWritten.get(relative);
    if (expiry !== undefined) {
      // 用「到达 + 防抖」的名义到期点比窗口，不用 this.now()：高负载下防抖回调可能被拖到
      // SELF_WRITE_WINDOW_MS 之外才跑，用墙钟会把本服务自己的写当外部改动漏出去
      // （watch.test.ts:97 全量 flaky 的根因）。锚定到达时刻只去掉「回调被拖晚」这一项，
      // 无拖晚时与旧判定逐字等价，窗口外的外部编辑照常广播。
      if (arrivedAt + DEBOUNCE_MS < expiry) {
        return;
      }
      this.selfWritten.delete(relative);
    }
    try {
      const info = await stat(join(this.root, ...relative.split('/')));
      if (this.stopped || this.generation !== generation) {
        return;
      }
      if (info.isDirectory()) {
        return;
      }
    } catch {
      return;
    }
    if (this.stopped || this.generation !== generation) {
      return;
    }
    this.onChange(relative);
  }
}

function normalizeRelativeWatchPath(rawPath: string): string {
  return rawPath.split('\\').join('/').replace(/^\.\//u, '');
}

/**
 * 原子写中转文件判定（仅检查末段文件名，避免误伤路径中或正常用户文件里的 `.tmp.`）：
 * - `<name>.tmp`（`writeTextAtomic` / `@psb/media` 派生写盘）；
 * - `<name>.tmp.<pid>[.<hex>]` / `<name>.tmp.<uuid>`（`chunk-store` / `web-release` 等原子中转）。
 */
function isStagingTempFile(relative: string): boolean {
  const base = basename(relative);
  return base.endsWith('.tmp') || /\.tmp\.(?:\d+(?:\.[0-9a-f]+)?|[0-9a-f-]{8,})$/iu.test(base);
}

function isAuthWatchedPath(relative: string): boolean {
  if (isStagingTempFile(relative)) {
    return false;
  }
  return relative === '.studio/auth.json' || relative === '.studio/sessions.json';
}

/**
 * 协作状态旁路监听白名单：仅通知 `CollabSyncTracker` 刷新对比，绝不触发 `file.changed`。
 * 保留 `.lock` 与 `.studio/**` 在 `isIgnored` 中，确保 `watch.test.ts` 契约不受影响。
 */
function isCollabWatchedPath(relative: string): boolean {
  if (isStagingTempFile(relative)) {
    return false;
  }
  return (
    relative === '.lock' ||
    relative === '.studio' ||
    relative === '.studio/ai-proposals' ||
    relative.startsWith('.studio/ai-proposals/') ||
    relative === '.studio/ai-prototypes' ||
    relative.startsWith('.studio/ai-prototypes/') ||
    relative === '.studio/ai-focus.json' ||
    relative === '.studio/ai-policy.json'
  );
}

/** 目录本身与目录下的东西都算（`dist` 与 `dist/…` 都不进事件）；`.tmp` 与 `.*.importing` 是中转文件。 */
function isIgnored(relative: string): boolean {
  const base = basename(relative);
  if (
    IGNORED_FILES.has(relative) ||
    isStagingTempFile(relative) ||
    (base.startsWith('.') && base.endsWith('.importing'))
  ) {
    return true;
  }
  return IGNORED_ROOTS.some((root) => relative === root || relative.startsWith(`${root}/`));
}
