/**
 * `.studio/ai-prototypes/` 白名单隔离存储与 `.gitignore` 幂等守卫契约测试（Wave 2-0 / ADR-0113）。
 */

import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  AI_PROTOTYPES_DIR_NAME,
  MAX_PROTOTYPE_FILE_BYTES,
  MCP_TOKENS_FILE_NAME,
  PROTOTYPE_ALLOWED_FILES,
  PROTOTYPE_CANONICAL_HTML_FILE,
  PROTOTYPE_ID_PATTERN,
  PrototypeStorageError,
  aiPrototypeDirPath,
  aiPrototypesDirPath,
  deletePrototype,
  ensureStudioGitignore,
  isAllowedPrototypeFileName,
  isValidPrototypeId,
  listPrototypes,
  mcpTokensFilePath,
  readPrototype,
  writePrototypeFiles,
  type PrototypeManifest,
} from '../../../packages/project-io/src/index.js';
import { makeTempDir, removeTempDir } from './helpers.js';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeTempDir(dir);
  }
});

function sampleManifest(id: string, overrides: Partial<PrototypeManifest> = {}): PrototypeManifest {
  return {
    version: 1,
    id,
    title: `原型 ${id}`,
    summary: '黑白对比展陈组件草案',
    status: 'draft',
    targetPageKinds: ['home'],
    tone: 'dark',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

async function createSymlinkOrSkip(
  target: string,
  linkPath: string,
  type: 'dir' | 'file' | 'junction',
): Promise<boolean> {
  try {
    await symlink(target, linkPath, type);
    return true;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'EPERM' || code === 'EACCES') {
      return false;
    }
    throw error;
  }
}

describe('ai-prototypes 路径常量与白名单校验', () => {
  it('暴露固定路径常量与路径构造函数', () => {
    expect(AI_PROTOTYPES_DIR_NAME).toBe('ai-prototypes');
    expect(MCP_TOKENS_FILE_NAME).toBe('mcp-tokens.json');
    expect(PROTOTYPE_CANONICAL_HTML_FILE).toBe('fragment.html');
    expect(MAX_PROTOTYPE_FILE_BYTES).toBe(128 * 1024);
    expect(PROTOTYPE_ALLOWED_FILES).toEqual([
      'prototype.json',
      'fragment.html',
      'style.css',
      'script.mjs',
      'data.json',
    ]);

    const root = join('D:', 'site-demo');
    expect(aiPrototypesDirPath(root)).toBe(join(root, '.studio', 'ai-prototypes'));
    expect(aiPrototypeDirPath(root, 'hero-grid')).toBe(
      join(root, '.studio', 'ai-prototypes', 'hero-grid'),
    );
    expect(mcpTokensFilePath(root)).toBe(join(root, '.studio', 'mcp-tokens.json'));
  });

  it('PROTOTYPE_ID_PATTERN 与 isValidPrototypeId 拦截越界、保留名与超长字符', () => {
    const validIds = ['ab', 'hero-grid_01', '01-proto', 'a'.repeat(64)];
    for (const id of validIds) {
      expect(PROTOTYPE_ID_PATTERN.test(id), id).toBe(true);
      expect(isValidPrototypeId(id), id).toBe(true);
    }

    const invalidIds = [
      '',
      'a',
      '.',
      '..',
      'Hero',
      'UPPER_CASE',
      '-leading-dash',
      '_leading-underscore',
      'a/b',
      'a\\b',
      'a..b',
      '../escape',
      'con',
      'nul',
      'prn',
      'aux',
      'com1',
      'com9',
      'lpt1',
      'lpt9',
      'hero ',
      'hero.',
      'a'.repeat(65),
      'hero\u0000id',
    ];
    for (const id of invalidIds) {
      expect(isValidPrototypeId(id), JSON.stringify(id)).toBe(false);
    }
  });

  it('isAllowedPrototypeFileName 严格放行 5 个扁平白名单文件并拒绝其余文件', () => {
    const allowed = ['prototype.json', 'fragment.html', 'style.css', 'script.mjs', 'data.json'];
    for (const name of allowed) {
      expect(isAllowedPrototypeFileName(name), name).toBe(true);
    }

    const disallowed = [
      'index.html',
      'evil.js',
      'sub/file.html',
      'sub\\file.html',
      '../fragment.html',
      'thumb-dark.webp',
      '',
    ];
    for (const name of disallowed) {
      expect(isAllowedPrototypeFileName(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe('ensureStudioGitignore 幂等守卫', () => {
  it('缺失 .gitignore 时新建；已有其他条目时追加；重复调用或已有 .studio 时不重复写入', async () => {
    const root = await makeTempDir('proto-gitignore', createdDirs);

    const first = await ensureStudioGitignore(root);
    expect(first).toEqual({ ensured: true, added: true });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.studio/\n');

    const second = await ensureStudioGitignore(root);
    expect(second).toEqual({ ensured: true, added: false });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.studio/\n');

    await writeFile(join(root, '.gitignore'), 'node_modules/\ndist/\n', 'utf8');
    const appended = await ensureStudioGitignore(root);
    expect(appended).toEqual({ ensured: true, added: true });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe(
      'node_modules/\ndist/\n.studio/\n',
    );

    await writeFile(join(root, '.gitignore'), '.studio\n', 'utf8');
    const alreadyBare = await ensureStudioGitignore(root);
    expect(alreadyBare).toEqual({ ensured: true, added: false });
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe('.studio\n');
  });
});

describe('ai-prototypes 读写列删闭环与安全边界', () => {
  it('空目录容错返回空列表与 null，写入后支持读取、排序列表与安全删除', async () => {
    const root = await makeTempDir('proto-crud', createdDirs);

    expect(await listPrototypes(root)).toEqual([]);
    expect(await readPrototype(root, 'hero-grid')).toBeNull();
    expect(await deletePrototype(root, 'hero-grid')).toBe(false);

    const first = await writePrototypeFiles(root, 'proto-alpha', {
      manifest: sampleManifest('proto-alpha', { updatedAt: '2026-12-18T09:00:00.000Z' }),
      files: {
        'fragment.html': '<section class="hero"><h2>{{text.title}}</h2></section>',
        'style.css': '.hero { color: var(--psb-ink); }',
        'script.mjs': 'export function init() {}',
        'data.json': '{"title":"光影"}',
      },
    });
    expect(first.manifest.id).toBe('proto-alpha');
    expect(first.files['fragment.html']).toContain('{{text.title}}');
    expect(first.files['style.css']).toContain('--psb-ink');
    expect(first.files['script.mjs']).toBe('export function init() {}');
    expect(first.files['data.json']).toBe('{"title":"光影"}');
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('.studio/');

    await writePrototypeFiles(root, 'proto-beta', {
      manifest: sampleManifest('proto-beta', { updatedAt: '2026-12-18T11:00:00.000Z' }),
      files: { 'fragment.html': '<section>Beta</section>' },
    });
    await writePrototypeFiles(root, 'proto-gamma', {
      manifest: sampleManifest('proto-gamma', { updatedAt: '2026-12-18T11:00:00.000Z' }),
      files: { 'fragment.html': '<section>Gamma</section>' },
    });

    // 放入非法目录与损坏清单验证 listPrototypes 容错跳过
    await mkdir(join(aiPrototypesDirPath(root), 'BAD_UPPER'), { recursive: true });
    await mkdir(join(aiPrototypesDirPath(root), 'corrupt-proto'), { recursive: true });
    await writeFile(
      join(aiPrototypesDirPath(root), 'corrupt-proto', 'prototype.json'),
      '{bad',
      'utf8',
    );

    const listed = await listPrototypes(root);
    expect(listed.map((item) => item.id)).toEqual(['proto-beta', 'proto-gamma', 'proto-alpha']);

    const readBack = await readPrototype(root, 'proto-alpha');
    expect(readBack?.manifest.title).toBe('原型 proto-alpha');
    expect(readBack?.path).toContain('proto-alpha');

    expect(await deletePrototype(root, 'proto-alpha')).toBe(true);
    expect(await deletePrototype(root, 'proto-alpha')).toBe(false);
    expect(await readPrototype(root, 'proto-alpha')).toBeNull();
    expect((await listPrototypes(root)).map((item) => item.id)).toEqual([
      'proto-beta',
      'proto-gamma',
    ]);
  });

  it('拦截超 128 KB 单文件、未知文件名与非法 protoId，且不落盘', async () => {
    const root = await makeTempDir('proto-limits', createdDirs);

    await expect(readPrototype(root, '../evil')).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'invalid-id',
    });
    await expect(deletePrototype(root, 'con')).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'invalid-id',
    });

    await expect(
      writePrototypeFiles(root, 'size-test', {
        manifest: sampleManifest('size-test'),
        files: {
          'fragment.html': 'x'.repeat(MAX_PROTOTYPE_FILE_BYTES + 1),
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof PrototypeStorageError && err.reason === 'file-too-large',
    );
    expect(await readPrototype(root, 'size-test')).toBeNull();

    await expect(
      writePrototypeFiles(root, 'size-manifest', {
        manifest: sampleManifest('size-manifest', {
          summary: 'm'.repeat(MAX_PROTOTYPE_FILE_BYTES + 1),
        }),
      }),
    ).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'file-too-large',
    });

    await expect(
      writePrototypeFiles(root, 'bad-file', {
        manifest: sampleManifest('bad-file'),
        files: {
          ...({ 'index.html': '<div>legacy</div>' } as Record<string, string>),
        },
      }),
    ).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'invalid-file',
    });

    await expect(
      writePrototypeFiles(root, 'bad-script', {
        manifest: sampleManifest('bad-script'),
        files: {
          ...({ 'evil.js': 'alert(1)' } as Record<string, string>),
        },
      }),
    ).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'invalid-file',
    });

    await expect(
      writePrototypeFiles(root, 'nested-file', {
        manifest: sampleManifest('nested-file'),
        files: {
          ...({ 'sub/file.html': '<div>nested</div>' } as Record<string, string>),
        },
      }),
    ).rejects.toMatchObject({
      name: 'PrototypeStorageError',
      reason: 'invalid-file',
    });
  });

  it('拦截指向根外目录的符号链接 / junction 与符号链接文件逃逸', async () => {
    const root = await makeTempDir('proto-symlink-root', createdDirs);
    const outside = await makeTempDir('proto-symlink-outside', createdDirs);
    await writeFile(
      join(outside, 'prototype.json'),
      JSON.stringify(sampleManifest('escape-dir')),
      'utf8',
    );
    await writeFile(join(outside, 'fragment.html'), '<section>escaped</section>', 'utf8');

    await mkdir(aiPrototypesDirPath(root), { recursive: true });

    const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
    const linkedDir = await createSymlinkOrSkip(
      outside,
      join(aiPrototypesDirPath(root), 'escape-dir'),
      dirLinkType,
    );
    if (linkedDir) {
      await expect(readPrototype(root, 'escape-dir')).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
      await expect(
        writePrototypeFiles(root, 'escape-dir', {
          manifest: sampleManifest('escape-dir'),
          files: { 'fragment.html': '<section>overwrite</section>' },
        }),
      ).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
      await expect(deletePrototype(root, 'escape-dir')).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
      // listPrototypes 遇到越界符号链接目录应安全跳过
      expect(await listPrototypes(root)).toEqual([]);
    }

    await writePrototypeFiles(root, 'file-escape', {
      manifest: sampleManifest('file-escape'),
      files: { 'style.css': '.ok {}' },
    });
    const linkedFile = await createSymlinkOrSkip(
      join(outside, 'fragment.html'),
      join(aiPrototypeDirPath(root, 'file-escape'), 'fragment.html'),
      'file',
    );
    if (linkedFile) {
      await expect(readPrototype(root, 'file-escape')).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
      await expect(
        writePrototypeFiles(root, 'file-escape', {
          manifest: sampleManifest('file-escape'),
          files: { 'fragment.html': '<section>new</section>' },
        }),
      ).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
    }

    // 确认外部目录未被任何修改或删除
    expect(await readFile(join(outside, 'fragment.html'), 'utf8')).toBe(
      '<section>escaped</section>',
    );
    await rm(resolve(outside, 'non-existent'), { force: true });

    // 指向同级原型目录或父目录的内部软链接同样必须拒绝（AUD-176）
    const siblingTarget = aiPrototypeDirPath(root, 'sibling-real');
    await mkdir(siblingTarget, { recursive: true });
    await writeFile(
      join(siblingTarget, 'prototype.json'),
      JSON.stringify(sampleManifest('sibling-real')),
      'utf8',
    );
    const linkedSibling = await createSymlinkOrSkip(
      siblingTarget,
      aiPrototypeDirPath(root, 'sibling-link'),
      'dir',
    );
    if (linkedSibling) {
      await expect(readPrototype(root, 'sibling-link')).rejects.toMatchObject({
        name: 'PrototypeStorageError',
        reason: 'escape',
      });
    }
  });

  it('readPrototype 对仅含旧版 index.html 的原型提供只读回退映射至 fragment.html', async () => {
    const root = await makeTempDir('proto-legacy-html', createdDirs);
    const protoDir = aiPrototypeDirPath(root, 'legacy-proto');
    await mkdir(protoDir, { recursive: true });
    await writeFile(
      join(protoDir, 'prototype.json'),
      JSON.stringify(sampleManifest('legacy-proto')),
      'utf8',
    );
    await writeFile(join(protoDir, 'index.html'), '<section>Legacy HTML</section>', 'utf8');

    const loaded = await readPrototype(root, 'legacy-proto');
    expect(loaded).not.toBeNull();
    expect(loaded?.files['fragment.html']).toBe('<section>Legacy HTML</section>');

    // 当同时存在 fragment.html 与 index.html 时，规范文件 fragment.html 优先
    await writeFile(join(protoDir, 'fragment.html'), '<section>Canonical HTML</section>', 'utf8');
    const canonicalLoaded = await readPrototype(root, 'legacy-proto');
    expect(canonicalLoaded?.files['fragment.html']).toBe('<section>Canonical HTML</section>');
  });
});
