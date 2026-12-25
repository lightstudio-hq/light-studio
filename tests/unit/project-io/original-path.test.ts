import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  normalizeOriginalRelativePath,
  resolveSafeOriginalPath,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeTempDir(dir);
  }
});

describe('original-path safety guard', () => {
  it('rejects traversal, NUL, drive letters, and paths outside assets/originals', () => {
    expect(normalizeOriginalRelativePath('')).toBeNull();
    expect(normalizeOriginalRelativePath('assets/originals/../secrets.txt')).toBeNull();
    expect(normalizeOriginalRelativePath('assets/originals/a\0b.jpg')).toBeNull();
    expect(normalizeOriginalRelativePath('C:/windows/system32/cmd.exe')).toBeNull();
    expect(normalizeOriginalRelativePath('/etc/passwd')).toBeNull();
    expect(normalizeOriginalRelativePath('content/assets.json')).toBeNull();
    expect(normalizeOriginalRelativePath('assets/originals/photo.jpg')).toBe(
      'assets/originals/photo.jpg',
    );
  });

  it('resolves regular originals and rejects symlink escapes', async () => {
    const root = await makeTempDir('orig-path-safe', dirs);
    const outside = await makeTempDir('orig-path-outside', dirs);
    const origDir = join(root, 'assets', 'originals');
    await mkdir(origDir, { recursive: true });
    await writeFile(join(origDir, 'ok.jpg'), 'ok-bytes', 'utf8');
    await writeFile(join(outside, 'secret.txt'), 'secret', 'utf8');

    const ok = await resolveSafeOriginalPath(root, 'assets/originals/ok.jpg');
    expect(ok.ok).toBe(true);

    const linkPath = join(origDir, 'evil.jpg');
    let linked = false;
    try {
      await symlink(join(outside, 'secret.txt'), linkPath);
      linked = true;
    } catch {
      // Windows without symlink privilege skips live symlink creation assertion.
    }
    if (linked) {
      const escaped = await resolveSafeOriginalPath(root, 'assets/originals/evil.jpg');
      expect(escaped.ok).toBe(false);
      if (!escaped.ok) {
        expect(escaped.reason).toBe('path-escape');
      }
    }
  });
});
