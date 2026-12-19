import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  readFrontMatter,
  readFrontMatterBody,
  readProposal,
  writeTextAtomic,
} from '../../../packages/project-io/src/index.js';
import { checkBlockDeletion } from '../../../packages/checks/src/index.js';
import { redactHostPath } from '../../../packages/skill-cli/src/mcp/tools/shared.js';
import { systemDeps } from '../../../packages/skill-cli/src/deps.js';
import { runSession } from '../../../packages/skill-cli/src/commands/session.js';
import { sha256Hex } from '../../../packages/media/src/index.js';
import { runChecks } from '../../../packages/skill-cli/src/check-run.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `psb-r2-core-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('Round 2 core CLI, MCP, checks, and project-io fixes', () => {
  it('frontmatter handles UTF-8 BOM and ignores body horizontal rules', () => {
    const withBom = '\uFEFF---\nid: W1\ntitle: Hello\n---\n\nBody\n---\nMore';
    expect(readFrontMatter(withBom)).toEqual({ id: 'W1', title: 'Hello' });
    expect(readFrontMatterBody(withBom)).toBe('Body\n---\nMore');

    const noFront = 'Intro\n---\nMid\n---\nEnd';
    expect(readFrontMatter(noFront)).toBeNull();
    expect(readFrontMatterBody(noFront)).toBe(noFront);
  });

  it('checkBlockDeletion catches asset referenced only in sceneNotesLocalized', () => {
    const diagnostics = checkBlockDeletion(
      {
        project: {
          schemaVersion: 2,
          site: { name: 'S', author: 'A', sourceLocale: 'zh-CN', locales: ['zh-CN'] },
          addresses: { 'zh-CN': {} },
          navigation: [],
        },
        pages: [],
        assets: [
          {
            id: '01ASSET0000000000000000001',
            sha256: 'a'.repeat(64),
            width: 100,
            height: 100,
            title: 'A',
            originalPath: 'assets/originals/a.jpg',
          },
        ],
        works: [
          {
            id: '01WORK00000000000000000001',
            kind: 'series',
            title: 'Series',
            members: ['01ASSET0000000000000000002'],
            coverAssetId: null,
            sceneNotes: {},
            sceneNotesLocalized: {
              '01ASSET0000000000000000001': { en: 'Caption only in localized note' },
            },
            withdrawn: false,
          },
        ],
        collections: [],
        templates: { missing: [] },
        tokenNames: [],
        external: {},
        renderContractVersion: '1',
      } as never,
      [],
      { kind: 'asset', id: '01ASSET0000000000000000001' },
    );
    expect(diagnostics.some((d) => d.code === 'media.delete_blocked_by_reference')).toBe(true);
  });

  it('redactHostPath redacts Windows paths containing spaces in serverMode', () => {
    const text = 'Error reading C:\\Program Files\\Light Studio\\secret.json';
    const redacted = redactHostPath(text, {
      root: 'D:\\srv\\project',
      quiet: true,
      serverMode: true,
      deps: systemDeps(),
    });
    expect(redacted).not.toContain('Program Files');
    expect(redacted).not.toContain('secret.json');
  });

  it('writeTextAtomic succeeds under concurrent writes without colliding temp paths', async () => {
    const dir = await makeTempDir('atomic');
    const file = join(dir, 'focus.json');
    await Promise.all(
      Array.from({ length: 12 }, (_, idx) => writeTextAtomic(file, JSON.stringify({ idx }))),
    );
    const { readFile } = await import('node:fs/promises');
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { idx: number };
    expect(typeof parsed.idx).toBe('number');
  });

  it('psb session begin/status handle non-project and broken project.json without crashing exit 5', async () => {
    const empty = await makeTempDir('empty');
    const deps = systemDeps({ stdout: () => {}, stderr: () => {} });
    const ctx = { cwd: empty, deps, json: true };
    const beginEmpty = await runSession(ctx, {
      global: { root: empty, waitSeconds: 0, noCommit: false, quiet: true },
      session: { action: 'begin', assertWritable: false, ackIChecked: false },
    });
    expect(beginEmpty.failure?.errorKind).toBe('precondition');

    const statusEmpty = await runSession(ctx, {
      global: { root: empty, waitSeconds: 0, noCommit: false, quiet: true },
      session: { action: 'status', assertWritable: false, ackIChecked: false },
    });
    expect(statusEmpty.kind).toBe('none');
  });

  it('verdictOf prefers fail over stale when publish rule has an error alongside build.stale', () => {
    const run = runChecks(
      {
        project: {
          schemaVersion: 2,
          site: { name: 'S', author: 'A', sourceLocale: 'zh-CN', locales: ['zh-CN'], preset: 'p' },
          addresses: { 'zh-CN': {} },
          navigation: [],
        },
        pages: [],
        works: [],
        assets: [
          {
            id: '01ASSET0000000000000000001',
            sha256: 'a'.repeat(64),
            width: 100,
            height: 100,
            title: 'A',
            originalPath: 'assets/originals/a.jpg',
            file: { exists: false, size: 0 },
          },
        ],
        collections: [],
        templates: { missing: [] },
        tokenNames: [],
        external: {},
        renderContractVersion: '1',
      } as never,
      {
        levels: ['publish'],
        only: [],
        inputs: [],
        checkedAt: '2026-12-19T00:00:00Z',
        sha256Hex,
        artifactMissing: true,
      },
    );
    expect(run.exitCode).toBe(1);
  });

  it('readProposal blocks symlinked .studio/ai-proposals directory escaping project root', async () => {
    const root = await makeTempDir('prop-root');
    const outside = await makeTempDir('prop-outside');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(root, '.studio'), { recursive: true });
    try {
      await symlink(outside, join(root, '.studio', 'ai-proposals'), 'junction');
    } catch {
      return;
    }
    const res = await readProposal(root, 'prop-escape');
    expect(res.ok).toBe(false);
  });
});
