/**
 * `GitService` 门面：串行队列真的焊在所有调用上（F-GIT-02）、保护现场、git 探针。
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createGitService,
  formatCommitMessage,
  gitIndexLockPath,
  GitServiceError,
  probeGit,
  runGit,
} from '../../../packages/git-service/src/index.js';
import { TestScene } from '../../support/scene.js';
import { initTestRepo, makeTempDir, removeTempDir, trimStdout, writeRepoFile } from './helpers.js';

const created: string[] = [];
let scene = new TestScene();

beforeEach(() => {
  scene = new TestScene();
});

afterEach(async () => {
  const drained = await scene.drain(5_000);
  if (!drained) {
    const retained = created.splice(0);
    console.error(
      `[r108] service.test: 保留 ${String(retained.length)} 个临时仓；` +
        'F-GIT-02 在飞提交未退出，不删除目录。',
    );
    return;
  }
  while (created.length > 0) {
    const dir = created.pop();
    if (dir === undefined) continue;
    try {
      await removeTempDir(dir);
    } catch (error) {
      console.error(`[r108] service.test: 清理失败，保留现场 ${dir}；${String(error)}`);
    }
  }
});

/** 三次保存一起发起——队列必须把它们压成三条串行提交。 */
async function commitThreeFiles(root: string): Promise<void> {
  const service = createGitService(root);

  for (const name of ['a', 'b', 'c'] as const) {
    await writeRepoFile(root, `content/${name}.md`, `内容 ${name}`);
  }

  const results = await scene.track(
    Promise.all(
      (['a', 'b', 'c'] as const).map((name) =>
        service.commit({
          message: formatCommitMessage({ command: 'build', summary: `保存 ${name}` }),
          paths: [`content/${name}.md`],
        }),
      ),
    ),
  );

  for (const result of results) {
    expect(result.ok).toBe(true);
  }
}

describe('createGitService', () => {
  it('F-GIT-02：三个并发保存排队串行 → 恰好 3 个提交、无 index.lock 残留、工作区干净', async () => {
    const root = await scene.track(initTestRepo(created));
    await commitThreeFiles(root);

    const service = createGitService(root);

    const log = await service.log();
    if (!log.ok) throw new Error('git log 失败');
    expect(log.value).toHaveLength(3);
    expect(log.value.map((entry) => entry.summary)).toEqual([
      'psb build: 保存 c',
      'psb build: 保存 b',
      'psb build: 保存 a',
    ]);

    expect(existsSync(gitIndexLockPath(root))).toBe(false);

    const status = await service.status();
    if (!status.ok) throw new Error('git status 失败');
    expect(status.value.clean).toBe(true);
  }, 20_000);

  it('commit 的失败不吞：信息不合规时抛 invalid-message', async () => {
    const root = await initTestRepo(created);
    const service = createGitService(root);

    await expect(service.commit({ message: '不是规定格式' })).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('restoreProtection：把当前改动整体留档，原因写进正文', async () => {
    const root = await initTestRepo(created);
    await writeRepoFile(root, 'content/x.md', '未保存的改动');

    const service = createGitService(root);
    const restored = await service.restoreProtection({ reason: '进程被强杀' });
    if (!restored.ok) throw new Error('保护现场失败');
    expect(restored.value.id).toMatch(/^[0-9a-f]{40}$/);

    const raw = await runGit(root, ['log', '-1', '--format=%B']);
    expect(trimStdout(raw.stdout)).toBe('psb restore: 保护现场\n\n- reason: 进程被强杀');

    const status = await service.status();
    if (!status.ok) throw new Error('git status 失败');
    expect(status.value.clean).toBe(true);
  });

  it('restoreProtection 在干净工作区抛 git-failed（没有现场可保护）', async () => {
    const root = await initTestRepo(created);
    const service = createGitService(root);

    try {
      await service.restoreProtection({ reason: '无事发生' });
    } catch (error) {
      expect(error).toBeInstanceOf(GitServiceError);
      expect((error as GitServiceError).reason).toBe('git-failed');
      return;
    }
    throw new Error('预期抛 GitServiceError(git-failed)');
  });
});

describe('probeGit', () => {
  it('本机有 git：返回版本号与执行目录', async () => {
    const probed = await probeGit();

    expect(probed.ok).toBe(true);
    if (!probed.ok) throw new Error('probeGit 失败');
    expect(probed.value.version).toMatch(/^\d+\.\d+/);
    expect(typeof probed.value.path).toBe('string');
  });

  it('PSB_GIT_EXECUTABLE 指向不存在文件时抛 git-not-found 且消息写随包 Git 不可用', async () => {
    const dir = await makeTempDir('probe-missing-git', created);
    const missing = join(dir, 'no-such-git.exe');

    const failure = await probeGit({ PSB_GIT_EXECUTABLE: missing }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(GitServiceError);
    const gitError = failure as GitServiceError;
    expect(gitError.reason).toBe('git-not-found');
    expect(gitError.message).toContain('随包 Git 不可用');
  });
});
