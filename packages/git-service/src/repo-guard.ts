/**
 * 仓库归属核验守卫。
 *
 * 独立于 `run.ts`，使测试对 `run.ts` 的 `runGit` mock 缝隙能完整拦截
 * `verifyOwnRepository` 内部的 `rev-parse --show-toplevel` 调用。
 */

import { runGit, sameRealPath } from './run.js';

export type VerifyOwnRepositoryResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'no-repository' | 'git-failed';
      readonly detail: string;
      readonly stderr: string;
    };

export async function verifyOwnRepository(
  root: string,
  env?: NodeJS.ProcessEnv,
): Promise<VerifyOwnRepositoryResult> {
  const top = await runGit(root, ['rev-parse', '--show-toplevel'], {
    ...(env === undefined ? {} : { env }),
  });
  if (top.exitCode !== 0) {
    if (/not a git repository/i.test(top.stderr)) {
      return { ok: false, reason: 'no-repository', detail: root, stderr: top.stderr };
    }
    return {
      ok: false,
      reason: 'git-failed',
      detail: 'rev-parse --show-toplevel',
      stderr: top.stderr,
    };
  }
  const topLevel = top.stdout.trim();
  if (topLevel === '' || !sameRealPath(topLevel, root)) {
    return {
      ok: false,
      reason: 'no-repository',
      detail: `top-level is ${topLevel === '' ? '(empty)' : topLevel}, expected ${root}`,
      stderr: top.stderr,
    };
  }
  return { ok: true };
}
