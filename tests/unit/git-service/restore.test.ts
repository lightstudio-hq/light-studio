import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import {
  APP_GIT_IDENTITY,
  GitServiceError,
  createGitService,
  gitAdd,
  gitInit,
  gitLog,
  gitRestoreCommitForward,
  gitShowCommitDiff,
  gitStatus,
  runGit,
} from '../../../packages/git-service/src/index.js';
import { makeOutsideRepoDir, removeOutsideRepoDir } from '../../support/scene.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeOutsideRepoDir(dir);
  }
});

async function initRepo(name: string): Promise<string> {
  const dir = await makeOutsideRepoDir(`git-restore-${name}`);
  dirs.push(dir);
  await gitInit(dir, { initialBranch: 'main' });
  await runGit(dir, ['config', 'user.name', 'Test Author']);
  await runGit(dir, ['config', 'user.email', 'test@example.com']);
  await runGit(dir, ['config', 'commit.gpgsign', 'false']);
  await runGit(dir, ['config', 'core.autocrlf', 'false']);
  return dir;
}

async function rawCommit(root: string, message: string): Promise<string> {
  await gitAdd(root, []);
  const res = await runGit(root, ['commit', '--quiet', '-m', message], {
    define: [
      ['user.name', 'Test Author'],
      ['user.email', 'test@example.com'],
      ['commit.gpgsign', 'false'],
    ],
  });
  expect(res.exitCode).toBe(0);
  const head = await runGit(root, ['rev-parse', 'HEAD']);
  return head.stdout.trim();
}

describe('gitShowCommitDiff', () => {
  it('shows diff and files cleanly for both root commit and subsequent commits, and truncates safely', async () => {
    const root = await initRepo('show-diff');
    await writeFile(join(root, 'alpha.txt'), '你好世界\nline 2\n', 'utf8');
    await writeFile(join(root, 'beta.txt'), 'beta v1\n', 'utf8');
    const c1 = await rawCommit(root, 'chore: initial commit');

    const rootDiff = await gitShowCommitDiff(root, c1);
    expect(rootDiff.commit).toBe(c1);
    expect(rootDiff.files).toEqual(['alpha.txt', 'beta.txt']);
    expect(rootDiff.diff).toContain('alpha.txt');
    expect(rootDiff.diff).toContain('你好世界');
    expect(rootDiff.truncated).toBe(false);

    await writeFile(join(root, 'alpha.txt'), '你好世界\n'.repeat(200), 'utf8');
    const c2 = await rawCommit(root, 'chore: expand alpha');
    const truncatedDiff = await gitShowCommitDiff(root, c2.slice(0, 12), { maxBytes: 120 });
    expect(truncatedDiff.commit).toBe(c2);
    expect(truncatedDiff.files).toEqual(['alpha.txt']);
    expect(truncatedDiff.truncated).toBe(true);
    expect(Buffer.byteLength(truncatedDiff.diff, 'utf8')).toBeLessThanOrEqual(120);
    expect(truncatedDiff.diff).not.toContain('\uFFFD');
  });

  it('rejects invalid and flag-like commit hashes', async () => {
    const root = await initRepo('show-diff-invalid');
    for (const badHash of ['', '--stat', '-n1', 'HEAD~1', 'main', '123456', 'zzzzzzz', 'abc;rm']) {
      await expect(gitShowCommitDiff(root, badHash)).rejects.toBeInstanceOf(GitServiceError);
    }
  });
});

describe('gitRestoreCommitForward', () => {
  it('restores tracked files forward on a clean tree without rewriting history or touching ignored files', async () => {
    const root = await initRepo('clean');
    await writeFile(join(root, '.gitignore'), 'assets/originals/\n.studio/\n', 'utf8');
    await writeFile(join(root, 'a.txt'), 'v1\n', 'utf8');
    await writeFile(join(root, 'c.txt'), 'keep me in v1\n', 'utf8');
    const commit1 = await rawCommit(root, 'feat: v1');

    // Ignored originals and studio state must stay 100% untouched.
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    await writeFile(join(root, 'assets', 'originals', 'photo.jpg'), 'RAW-ORIGINAL-BYTES', 'utf8');
    await mkdir(join(root, '.studio'), { recursive: true });
    await writeFile(join(root, '.studio', 'session.json'), '{"ok":true}', 'utf8');

    // Commit 2 modifies a.txt, adds b.txt, deletes c.txt.
    await writeFile(join(root, 'a.txt'), 'v2\n', 'utf8');
    await writeFile(join(root, 'b.txt'), 'added in v2\n', 'utf8');
    const rmC = await runGit(root, ['rm', '--quiet', 'c.txt']);
    expect(rmC.exitCode).toBe(0);
    const commit2 = await rawCommit(root, 'feat: v2');

    const service = createGitService(root);
    const outcome = await service.restoreCommitForward(commit1, APP_GIT_IDENTITY);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.targetCommitId).toBe(commit1);
    expect(outcome.previousCommitId).toBe(commit2);
    expect(outcome.snapshotCommitId).toBeNull();
    expect(outcome.restoredCommitId).not.toBe(commit1);
    expect(outcome.restoredCommitId).not.toBe(commit2);

    // History grew +1 forward commit; commit2 is preserved as parent.
    const log = await gitLog(root, { limit: 10 });
    expect(log.ok).toBe(true);
    if (log.ok) {
      expect(log.value.map((entry) => entry.id)).toEqual([
        outcome.restoredCommitId,
        commit2,
        commit1,
      ]);
      expect(log.value[0]?.summary).toBe(
        `chore(restore): restore content to ${commit1.slice(0, 7)}`,
      );
    }

    // Tracked files match commit1 exactly.
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('v1\n');
    expect(await readFile(join(root, 'c.txt'), 'utf8')).toBe('keep me in v1\n');
    expect(existsSync(join(root, 'b.txt'))).toBe(false);

    // Ignored files untouched and status clean.
    expect(await readFile(join(root, 'assets', 'originals', 'photo.jpg'), 'utf8')).toBe(
      'RAW-ORIGINAL-BYTES',
    );
    expect(await readFile(join(root, '.studio', 'session.json'), 'utf8')).toBe('{"ok":true}');
    const status = await gitStatus(root);
    expect(status.ok && status.value.clean).toBe(true);
  });

  it('auto-snapshots dirty tracked and untracked files before forward restore', async () => {
    const root = await initRepo('dirty');
    await writeFile(join(root, '.gitignore'), 'assets/originals/\n', 'utf8');
    await writeFile(join(root, 'page.md'), 'original v1\n', 'utf8');
    const commit1 = await rawCommit(root, 'feat: v1');

    await writeFile(join(root, 'page.md'), 'committed v2\n', 'utf8');
    const commit2 = await rawCommit(root, 'feat: v2');

    // Create dirty edits (modified tracked + untracked non-ignored) and ignored file.
    await writeFile(join(root, 'page.md'), 'unsaved draft v3\n', 'utf8');
    await writeFile(join(root, 'notes.md'), 'untracked note\n', 'utf8');
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    await writeFile(join(root, 'assets', 'originals', 'raw.dng'), 'KEEP', 'utf8');

    const outcome = await gitRestoreCommitForward(root, commit1, APP_GIT_IDENTITY);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.previousCommitId).toBe(commit2);
    expect(outcome.snapshotCommitId).not.toBeNull();

    // Auto-snapshot commit holds the user's unsaved edits!
    const snapPage = await runGit(root, ['show', `${outcome.snapshotCommitId}:page.md`]);
    const snapNote = await runGit(root, ['show', `${outcome.snapshotCommitId}:notes.md`]);
    expect(snapPage.stdout).toBe('unsaved draft v3\n');
    expect(snapNote.stdout).toBe('untracked note\n');

    // Working tree restored cleanly to commit1; untracked note moved off disk into snapshot.
    expect(await readFile(join(root, 'page.md'), 'utf8')).toBe('original v1\n');
    expect(existsSync(join(root, 'notes.md'))).toBe(false);
    expect(await readFile(join(root, 'assets', 'originals', 'raw.dng'), 'utf8')).toBe('KEEP');

    // Full history: restore -> snapshot -> commit2 -> commit1.
    const log = await gitLog(root, { limit: 10 });
    expect(log.ok).toBe(true);
    if (log.ok) {
      expect(log.value.map((entry) => entry.id)).toEqual([
        outcome.restoredCommitId,
        outcome.snapshotCommitId,
        commit2,
        commit1,
      ]);
      expect(log.value[1]?.summary).toBe(
        `chore(snapshot): auto-save before restore to ${commit1.slice(0, 7)}`,
      );
    }
  });

  it('re-materializes tracked files deleted on disk under excluded prefixes while keeping untracked excluded files out of snapshots', async () => {
    const root = await initRepo('missing-tracked-original');
    await mkdir(join(root, 'assets', 'originals'), { recursive: true });
    const trackedOrig = join(root, 'assets', 'originals', 'tracked.png');
    await writeFile(trackedOrig, 'TRACKED-ORIGINAL-BYTES', 'utf8');
    await writeFile(join(root, 'page.md'), 'v1\n', 'utf8');
    const commit1 = await rawCommit(root, 'feat: v1 with tracked original');

    await writeFile(join(root, 'page.md'), 'v2\n', 'utf8');
    await rawCommit(root, 'feat: v2');

    // Delete the tracked original on disk and add an untracked file under assets/originals/.
    await rm(trackedOrig, { force: true });
    const untrackedOrig = join(root, 'assets', 'originals', 'untracked.png');
    await writeFile(untrackedOrig, 'UNTRACKED-BYTES', 'utf8');
    await writeFile(join(root, 'page.md'), 'dirty v3\n', 'utf8');

    const outcome = await gitRestoreCommitForward(root, commit1, APP_GIT_IDENTITY);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.snapshotCommitId).not.toBeNull();
    // Untracked original must remain excluded from the auto-snapshot and untouched on disk.
    const snapShow = await runGit(root, [
      'cat-file',
      '-e',
      `${outcome.snapshotCommitId}:assets/originals/untracked.png`,
    ]);
    expect(snapShow.exitCode).not.toBe(0);
    expect(await readFile(untrackedOrig, 'utf8')).toBe('UNTRACKED-BYTES');

    // Tracked original missing on disk must be re-materialized from the index.
    expect(await readFile(trackedOrig, 'utf8')).toBe('TRACKED-ORIGINAL-BYTES');
    expect(await readFile(join(root, 'page.md'), 'utf8')).toBe('v1\n');
  });

  it('rejects invalid hashes, nonexistent commits, and active index.lock', async () => {
    const root = await initRepo('guards');
    await writeFile(join(root, 'a.txt'), 'v1\n', 'utf8');
    const c1 = await rawCommit(root, 'feat: v1');

    expect((await gitRestoreCommitForward(root, '--hard')).ok).toBe(false);
    expect(await gitRestoreCommitForward(root, 'deadbeef')).toEqual(
      expect.objectContaining({ ok: false, reason: 'commit-not-found' }),
    );

    const lockFile = join(root, '.git', 'index.lock');
    await writeFile(lockFile, 'busy', 'utf8');
    const locked = await gitRestoreCommitForward(root, c1);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.reason).toBe('index-lock');
  });

  it('excludes derived/runtime/sensitive paths from auto-snapshot even without .gitignore and rejects detached HEAD', async () => {
    const root = await initRepo('snapshot-exclusions');
    await writeFile(join(root, 'page.md'), 'v1\n', 'utf8');
    const c1 = await rawCommit(root, 'feat: v1');

    await writeFile(join(root, 'page.md'), 'v2\n', 'utf8');
    await rawCommit(root, 'feat: v2');

    // No .gitignore: create sensitive/derived/runtime untracked files alongside a real content edit
    await writeFile(join(root, 'page.md'), 'dirty content\n', 'utf8');
    await mkdir(join(root, 'assets', 'public', 'a'.repeat(64)), { recursive: true });
    await writeFile(join(root, 'assets', 'public', 'a'.repeat(64), '960.webp'), 'WEBP', 'utf8');
    await mkdir(join(root, 'exports'), { recursive: true });
    await writeFile(join(root, 'exports', 'site.zip'), 'ZIP', 'utf8');
    await writeFile(join(root, '.lock'), '{"pid":1}', 'utf8');
    await mkdir(join(root, '.studio'), { recursive: true });
    await writeFile(join(root, '.studio', 'auth.json'), '{"secret":"x"}', 'utf8');

    const outcome = await gitRestoreCommitForward(root, c1);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    // Runtime & derived files survive intact on disk
    expect(existsSync(join(root, 'assets', 'public', 'a'.repeat(64), '960.webp'))).toBe(true);
    expect(existsSync(join(root, 'exports', 'site.zip'))).toBe(true);
    expect(existsSync(join(root, '.lock'))).toBe(true);
    expect(existsSync(join(root, '.studio', 'auth.json'))).toBe(true);
    // And were never committed into the auto-snapshot
    const snapTree = await runGit(root, [
      'ls-tree',
      '-r',
      '--name-only',
      outcome.snapshotCommitId!,
    ]);
    expect(snapTree.stdout).toContain('page.md');
    expect(snapTree.stdout).not.toContain('assets/public');
    expect(snapTree.stdout).not.toContain('exports/site.zip');
    expect(snapTree.stdout).not.toContain('.lock');
    expect(snapTree.stdout).not.toContain('.studio/auth.json');

    // Detached HEAD must be rejected cleanly
    await runGit(root, ['checkout', '--detach', c1]);
    const detached = await gitRestoreCommitForward(root, c1);
    expect(detached.ok).toBe(false);
    if (!detached.ok) {
      expect(detached.detail).toContain('detached-head');
    }
  });

  it('ignores locally configured core.hooksPath and diff.external by default in runGit', async () => {
    const root = await initRepo('hook-bypass');
    const hooksDir = join(root, '..', `hooks-${Date.now()}`);
    await mkdir(hooksDir, { recursive: true });
    const marker = join(hooksDir, 'hook-ran.txt');
    const hookFile = join(hooksDir, 'pre-commit');
    await writeFile(hookFile, `#!/bin/sh\necho ran > "${marker.replaceAll('\\', '/')}"\nexit 1\n`, {
      mode: 0o755,
    });
    const extDiffFile = join(hooksDir, 'ext-diff.sh');
    const diffMarker = join(hooksDir, 'diff-ran.txt');
    await writeFile(
      extDiffFile,
      `#!/bin/sh\necho diff > "${diffMarker.replaceAll('\\', '/')}"\nexit 0\n`,
      { mode: 0o755 },
    );
    await runGit(root, ['config', '--local', 'core.hooksPath', hooksDir.replaceAll('\\', '/')]);
    await runGit(root, ['config', '--local', 'diff.external', extDiffFile.replaceAll('\\', '/')]);

    await writeFile(join(root, 'a.txt'), 'changed\n', 'utf8');
    const diffRes = await runGit(root, ['diff', '--', 'a.txt']);
    expect(diffRes.exitCode).toBe(0);
    expect(await readFile(diffMarker, 'utf8').catch(() => null)).toBeNull();

    await runGit(root, ['add', 'a.txt']);
    const commitRes = await runGit(root, ['commit', '-m', 'should bypass hook']);
    expect(commitRes.exitCode).toBe(0);
    expect(await readFile(marker, 'utf8').catch(() => null)).toBeNull();
    await rm(hooksDir, { recursive: true, force: true });
  });
});
