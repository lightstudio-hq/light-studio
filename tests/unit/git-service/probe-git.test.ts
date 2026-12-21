/**
 * `probeGit` 共享 execa 辅助函数的跨平台回归测试。
 *
 * 重点覆盖 PR #35 抽离 `runGitExeca` 时的关键契约：
 * - 两次探测调用共用同一组安全选项（`shell: false` / `reject: false` / `extendEnv: false` / `windowsHide: true` / `stripFinalNewline: true`）；
 * - 随包 Git（`PSB_GIT_EXECUTABLE` 指向存在的文件）启动报 `ENOENT` 时仍明确提示「随包 Git 不可用」；
 * - 系统 PATH 上找不到 `git` 时提示「PATH 上找不到 git 可执行文件」；
 * - `--exec-path` 阶段非 `ENOENT` 启动异常映射为 `git-failed` 并保留对应参数。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execaMock = vi.hoisted(() => vi.fn());

vi.mock('../../../packages/git-service/node_modules/execa/index.js', () => ({
  execa: execaMock,
}));

import { GitServiceError, probeGit } from '../../../packages/git-service/src/index.js';

const createdDirs: string[] = [];

async function makeFakeBundledGit(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'psb-probe-git-'));
  createdDirs.push(dir);
  const exePath = join(dir, 'fake-git.exe');
  await writeFile(exePath, '', 'utf8');
  return exePath;
}

beforeEach(() => {
  execaMock.mockReset();
});

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('probeGit 共享 execa 辅助函数与错误区分', () => {
  it('成功探测时以同一组安全参数分别调用 --version 与 --exec-path', async () => {
    execaMock
      .mockResolvedValueOnce({ stdout: 'git version 2.47.1', stderr: '', exitCode: 0 })
      .mockResolvedValueOnce({ stdout: '/usr/libexec/git-core', stderr: '', exitCode: 0 });

    const probed = await probeGit({ PSB_GIT_EXECUTABLE: '' });
    expect(probed).toEqual({
      ok: true,
      value: { version: '2.47.1', path: '/usr/libexec/git-core' },
    });

    expect(execaMock).toHaveBeenCalledTimes(2);
    expect(execaMock.mock.calls[0]?.slice(0, 2)).toEqual(['git', ['--version']]);
    expect(execaMock.mock.calls[1]?.slice(0, 2)).toEqual(['git', ['--exec-path']]);

    for (const call of execaMock.mock.calls) {
      expect(call[2]).toMatchObject({
        shell: false,
        reject: false,
        extendEnv: false,
        windowsHide: true,
        stripFinalNewline: true,
      });
    }
  });

  it('随包 Git 启动抛 ENOENT 时保留「随包 Git 不可用」提示', async () => {
    const fakeExe = await makeFakeBundledGit();
    const enoent = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    execaMock.mockRejectedValueOnce(enoent);

    const failure = await probeGit({ PSB_GIT_EXECUTABLE: fakeExe }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(GitServiceError);
    const gitError = failure as GitServiceError;
    expect(gitError.reason).toBe('git-not-found');
    expect(gitError.message).toBe(`随包 Git 不可用：${fakeExe}`);
    expect(gitError.command).toEqual(['--version']);
  });

  it('系统 PATH 上 git 抛 ENOENT 时提示「PATH 上找不到 git 可执行文件」', async () => {
    const enoent = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
    execaMock.mockRejectedValueOnce(enoent);

    const failure = await probeGit({ PSB_GIT_EXECUTABLE: '' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitServiceError);
    const gitError = failure as GitServiceError;
    expect(gitError.reason).toBe('git-not-found');
    expect(gitError.message).toBe('PATH 上找不到 git 可执行文件');
    expect(gitError.command).toEqual(['--version']);
  });

  it('--exec-path 阶段遇到非 ENOENT 启动失败时抛 git-failed 并记录对应参数', async () => {
    execaMock
      .mockResolvedValueOnce({ stdout: 'git version 2.47.1', stderr: '', exitCode: 0 })
      .mockRejectedValueOnce(new Error('boom'));

    const failure = await probeGit({ PSB_GIT_EXECUTABLE: '' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitServiceError);
    const gitError = failure as GitServiceError;
    expect(gitError.reason).toBe('git-failed');
    expect(gitError.message).toContain('git 子进程启动失败');
    expect(gitError.command).toEqual(['--exec-path']);
  });
});
