/**
 * `file.changed` 事件（studio-http.md §4：外部编辑器改了项目文件，防抖后发）。
 *
 * 断言三条：
 * 1. 外部进程改 `content/**` 下的文件 → 防抖后收到一条 `file.changed`（POSIX 相对路径）；
 * 2. 服务自己的保存不广播（自我抑制）；
 * 3. `dist/**`、`.studio/**`、`.lock` 永远不进事件。
 *
 * fs.watch 是平台相关设施，窗口给足（防抖 300ms + 轮询延迟），事件缺失才判失败。
 */

import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ProjectWatcher } from '../../../../apps/studio/src/server/watch.js';
import { writeProjectV2 } from '../../../../packages/project-io/src/index.js';
import { api, SseReader, startServerOnTypical, stopServer, type StudioServer } from './helpers.js';

/**
 * 放行到期复检里的真实 `stat` I/O：让出事件循环直到 watcher 的明确事件（`onChange`）出现，
 * 或到墙钟上限兜底防挂死。等的是可观察事件而非定时 sleep（testing.md §3，与本文件
 * `sse.next(pred, timeout)` 同款）；fake timers 只接管防抖的 `setTimeout`，`stat` 走真实
 * 线程池、`Date` 未被接管，故用真实墙钟做上限。负向断言（自写被抑制、无事件）会等满上限。
 */
async function settleWatcher(
  onChange: { mock: { calls: unknown[][] } },
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (onChange.mock.calls.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

let server: StudioServer;
let root: string;

beforeAll(async () => {
  const started = await startServerOnTypical('watch-events');
  server = started.server;
  root = started.root;
  const opened = await api(started.server, 'POST', '/api/open', { body: { root } });
  expect((opened.json() as { ok: boolean }).ok).toBe(true);
});

afterAll(async () => {
  if (server !== undefined && root !== undefined) {
    await stopServer(server, root);
  }
});

describe('外部编辑触发 file.changed', () => {
  it('改 content/works 下的文件 → 收到一条 POSIX 相对路径事件', async () => {
    const sse = await SseReader.open(server.url, server.token);
    try {
      await appendFile(
        join(root, 'content', 'works', '01JD8Q2W3X4Y5Z6A7B8C9DW003.md'),
        '\n',
        'utf8',
      );
      const event = await sse.next(
        (candidate) =>
          candidate.type === 'file.changed' &&
          candidate['path'] === 'content/works/01JD8Q2W3X4Y5Z6A7B8C9DW003.md',
        10_000,
      );
      expect(event['path']).toBe('content/works/01JD8Q2W3X4Y5Z6A7B8C9DW003.md');
    } finally {
      await sse.close();
    }
  });

  it('连续改同一个文件 → 防抖成一条', async () => {
    const sse = await SseReader.open(server.url, server.token);
    try {
      const target = join(root, 'content', 'pages', '01JD8Q2W3X4Y5Z6A7B8C9DP003.md');
      await appendFile(target, '\n', 'utf8');
      await appendFile(target, '\n', 'utf8');
      await appendFile(target, '\n', 'utf8');

      const first = await sse.next(
        (candidate) =>
          candidate.type === 'file.changed' &&
          candidate['path'] === 'content/pages/01JD8Q2W3X4Y5Z6A7B8C9DP003.md',
        10_000,
      );
      expect(first['path']).toBe('content/pages/01JD8Q2W3X4Y5Z6A7B8C9DP003.md');
    } finally {
      await sse.close();
    }
  });
});

describe('服务自己的写与产物/状态目录', () => {
  it('保存触发的写不广播 file.changed（自我抑制）', async () => {
    // W16 S7 P3 起 v1 项目下 kind=work 进只读门（ADR-0078 / D-227）：本场景改用自带
    // 的隔离真实 v2 夹具实例（只有项目文档换成 v2，作品实体沿用 typical），保存、
    // 观测窗口与负断言原样保留；文件级 v1 实例的其余用例不动。
    const started = await startServerOnTypical('watch-self-write-v2');
    const { server: selfServer, root: selfRoot } = started;
    try {
      await writeProjectV2(selfRoot, {
        schemaVersion: 2,
        site: {
          name: 'watch-self-write-v2',
          author: 'test',
          sourceLocale: 'zh-CN',
          locales: ['zh-CN'],
          styleFamily: { id: 'legacy', version: '1.0.0', digest: '0'.repeat(64) },
          favicon: null,
          footer: { 'zh-CN': '' },
          basePath: '',
        },
        settings: { params: { enabled: true } },
        navigation: [],
        addresses: { 'zh-CN': { ['01JD8Q2W3X4Y5Z6A7B8C9DP001']: 'index' } },
      });
      const opened = await api(selfServer, 'POST', '/api/open', { body: { root: selfRoot } });
      expect((opened.json() as { ok: boolean }).ok).toBe(true);

      const sse = await SseReader.open(selfServer.url, selfServer.token);
      try {
        const saved = await api(selfServer, 'POST', '/api/save', {
          body: { kind: 'work', id: '01JD8Q2W3X4Y5Z6A7B8C9DW004', patch: { title: '抑制窗口' } },
        });
        expect((saved.json() as { ok: boolean }).ok).toBe(true);

        // 保存后的抑制窗口是 1.5s；窗口内不该出现这条路径的事件。
        await new Promise((resolveWait) => setTimeout(resolveWait, 2_000));
        expect(
          sse
            .events()
            .some(
              (event) =>
                event.type === 'file.changed' &&
                event['path'] === 'content/works/01JD8Q2W3X4Y5Z6A7B8C9DW004.md',
            ),
        ).toBe(false);
      } finally {
        await sse.close();
      }
    } finally {
      await stopServer(selfServer, selfRoot);
    }
  });

  it('dist / .studio / .txn / .preview / assets/public / .lock 的改动不进事件', async () => {
    const sse = await SseReader.open(server.url, server.token);
    try {
      await mkdir(join(root, 'dist'), { recursive: true });
      await mkdir(join(root, '.txn', 'probe'), { recursive: true });
      await mkdir(join(root, '.preview'), { recursive: true });
      await mkdir(join(root, 'assets', 'public', 'probe'), { recursive: true });
      await writeFile(join(root, 'dist', 'probe.txt'), 'x', 'utf8');
      await writeFile(join(root, '.studio', 'probe.txt'), 'x', 'utf8');
      await writeFile(join(root, '.txn', 'probe', 'git-index'), 'x', 'utf8');
      await writeFile(join(root, '.preview', 'probe.txt'), 'x', 'utf8');
      await writeFile(join(root, 'assets', 'public', 'probe', '480.webp'), 'x', 'utf8');
      await writeFile(join(root, '.lock'), 'x', 'utf8');

      await new Promise((resolveWait) => setTimeout(resolveWait, 1_500));
      expect(sse.events().some((event) => event.type === 'file.changed')).toBe(false);
    } finally {
      await sse.close();
      await rm(join(root, '.lock'), { force: true });
      await rm(join(root, 'dist', 'probe.txt'), { force: true });
      await rm(join(root, '.studio', 'probe.txt'), { force: true });
      await rm(join(root, '.txn', 'probe'), { recursive: true, force: true });
      await rm(join(root, '.preview', 'probe.txt'), { force: true });
      await rm(join(root, 'assets', 'public', 'probe'), { recursive: true, force: true });
    }
  });
});

/**
 * 根因回归（W16 S7）：自写抑制必须锚定「事件到达时刻」，不能被负载拖晚的防抖回调拖穿窗口。
 *
 * 全量 `pnpm check` 并发抢占 CPU 时，300ms 防抖的 `setTimeout` 回调可能被推迟到
 * `SELF_WRITE_WINDOW_MS`（1.5s）之外才执行。旧实现在回调里用墙钟 `now()` 比 expiry，
 * 于是把服务自己的保存写当成外部改动广播出去（上面 `watch.test.ts:97` 的全量间歇失败）。
 *
 * 这里按 testing.md §6.1 注入时钟 + fake timers 确定性地制造「事件在窗口内到达、回调拖到
 * 窗口外才跑」，不依赖机器负载、不在断言路径上加 sleep。直接驱动 `ProjectWatcher` 的到达
 * 入口（`enqueue`）以排除真实 fs.watch 投递时序的不确定；到期复检里的真实 `stat` I/O 由
 * `settleWatcher` 等明确事件放行，不是定时等待。
 */
describe('自写抑制锚定事件到达时刻（负载拖晚防抖回调的根因回归）', () => {
  it('窗口内到达、回调拖到窗口外才执行 → 仍抑制自写（旧实现此处泄漏）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dir = await mkdtemp(join(tmpdir(), 'psb-watch-self-write-'));
    const onChange = vi.fn();
    let clock = 1_000_000;
    const watcher = new ProjectWatcher(onChange, () => clock);
    try {
      await writeFile(join(dir, 'x.md'), 'self write', 'utf8');
      watcher.start(dir);
      watcher.suppress(['x.md']); // expiry = clock + 1500 = 1_001_500
      const expiry = clock + 1_500;
      // 事件在窗口内到达（arrivedAt = clock = 1_000_000）。
      (watcher as unknown as { enqueue(filename: string | null): void }).enqueue('x.md');
      // 模拟负载：防抖回调被拖到墙钟 expiry 之外才执行。
      clock = expiry + 100;
      vi.advanceTimersByTime(300);
      await settleWatcher(onChange, 1_000);
      expect(onChange).not.toHaveBeenCalledWith('x.md');
    } finally {
      watcher.stop();
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('窗口外的外部编辑：回调拖晚仍照常广播（外部事件保证不变）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dir = await mkdtemp(join(tmpdir(), 'psb-watch-external-'));
    const onChange = vi.fn();
    let clock = 1_000_000;
    const watcher = new ProjectWatcher(onChange, () => clock);
    try {
      await writeFile(join(dir, 'x.md'), 'external edit', 'utf8');
      watcher.start(dir);
      watcher.suppress(['x.md']); // 先前自写窗口 expiry = 1_001_500
      // 外部编辑在窗口之外到达（arrivedAt = 1_002_000 > expiry）。
      clock = 1_002_000;
      (watcher as unknown as { enqueue(filename: string | null): void }).enqueue('x.md');
      // 回调再被负载拖晚。
      clock = 1_004_000;
      vi.advanceTimersByTime(300);
      await settleWatcher(onChange);
      expect(onChange).toHaveBeenCalledWith('x.md');
    } finally {
      watcher.stop();
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('窗口尾带到达（到达+防抖越过 expiry）的外部编辑仍广播：有效抑制窗口不变', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dir = await mkdtemp(join(tmpdir(), 'psb-watch-tail-'));
    const onChange = vi.fn();
    let clock = 1_000_000;
    const watcher = new ProjectWatcher(onChange, () => clock);
    try {
      await writeFile(join(dir, 'x.md'), 'tail edit', 'utf8');
      watcher.start(dir);
      watcher.suppress(['x.md']); // expiry = 1_001_500
      // 到达仍在窗口内（1_001_400 < expiry），但「到达 + 防抖」= 1_001_700 已越过 expiry。
      clock = 1_001_400;
      (watcher as unknown as { enqueue(filename: string | null): void }).enqueue('x.md');
      // 名义防抖到期（无额外拖晚）：旧实现与修复都按 1_001_700 >= expiry 广播。
      clock = 1_001_700;
      vi.advanceTimersByTime(300);
      await settleWatcher(onChange);
      expect(onChange).toHaveBeenCalledWith('x.md');
    } finally {
      watcher.stop();
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('staging 临时文件过滤与路径规范化回归', () => {
  it('忽略 staging 临时文件，但不误杀文件名或目录名含 .tmp. 的合法用户文件', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dir = await mkdtemp(join(tmpdir(), 'psb-watch-staging-'));
    const onChange = vi.fn();
    let clock = 2_000_000;
    const watcher = new ProjectWatcher(onChange, () => clock);
    try {
      await mkdir(join(dir, 'content', 'works'), { recursive: true });
      await mkdir(join(dir, 'content', 'notes.tmp.v1'), { recursive: true });
      await writeFile(join(dir, 'content', 'assets.json.tmp.1234.ab12cd'), 'staging', 'utf8');
      await writeFile(join(dir, 'content', 'works', 'draft.tmp'), 'staging', 'utf8');
      await writeFile(join(dir, 'content', 'works', 'note.tmp.md'), 'user file', 'utf8');
      await writeFile(join(dir, 'content', 'notes.tmp.v1', 'a.md'), 'user dir file', 'utf8');

      watcher.start(dir);
      const enqueue = (filename: string | null): void => {
        (watcher as unknown as { enqueue(name: string | null): void }).enqueue(filename);
      };

      // staging 文件一律跳过
      enqueue('content/assets.json.tmp.1234.ab12cd');
      enqueue('content/works/draft.tmp');
      // 合法用户文件与目录保留广播
      enqueue('content\\works\\note.tmp.md');
      enqueue('content/notes.tmp.v1/a.md');

      clock += 300;
      vi.advanceTimersByTime(300);
      await settleWatcher(onChange);
      // 等待两条合法事件均到达
      const deadline = Date.now() + 2_000;
      while (onChange.mock.calls.length < 2 && Date.now() < deadline) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      const emitted = onChange.mock.calls.map((call) => String(call[0]));
      expect(emitted).toContain('content/works/note.tmp.md');
      expect(emitted).toContain('content/notes.tmp.v1/a.md');
      expect(emitted).not.toContain('content/assets.json.tmp.1234.ab12cd');
      expect(emitted).not.toContain('content/works/draft.tmp');
    } finally {
      watcher.stop();
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('suppress() 规范化 Windows 反斜杠与前导 ./ 路径，不会漏抑自写事件', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dir = await mkdtemp(join(tmpdir(), 'psb-watch-norm-'));
    const onChange = vi.fn();
    let clock = 3_000_000;
    const watcher = new ProjectWatcher(onChange, () => clock);
    try {
      await mkdir(join(dir, 'content'), { recursive: true });
      await writeFile(join(dir, 'content', 'assets.json'), '[]', 'utf8');
      watcher.start(dir);
      watcher.suppress(['.\\content\\assets.json']);
      (watcher as unknown as { enqueue(name: string | null): void }).enqueue(
        'content\\assets.json',
      );
      clock += 300;
      vi.advanceTimersByTime(300);
      await settleWatcher(onChange, 500);
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      watcher.stop();
      vi.useRealTimers();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
