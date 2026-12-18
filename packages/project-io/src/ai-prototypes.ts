/**
 * `.studio/ai-prototypes/` 白名单隔离读写与 `.gitignore` 幂等守卫（Wave 2-0 / ADR-0113）。
 *
 * 安全边界：
 * 1. 原型根目录固定为 `<root>/.studio/ai-prototypes/<protoId>/`，严格扁平结构；
 * 2. 仅允许 `prototype.json`、`fragment.html`、`style.css`、`script.mjs`、`data.json` 5 个文件；
 * 3. `protoId` 强制小写数字与 `_-` 组合（2..64 位），拦截 `.`、`..`、斜杠、控制字符与 Windows 保留设备名；
 * 4. 全部读写删操作均对 `<root>`、`.studio`、`.studio/ai-prototypes`、`<protoId>` 及目标文件执行 `lstat` + `realpath` 越界核对；
 * 5. 写入前幂等确保 `<root>/.gitignore` 包含 `.studio/`，绝不污染用户站点 Git 历史。
 */

import { lstat, mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { writeTextAtomic } from './atomic.js';
import { canonicalJson } from './canonical.js';
import {
  GITIGNORE_FILE_NAME,
  aiPrototypeDirPath,
  aiPrototypesDirPath,
  studioDirPath,
} from './paths.js';
import { isPathWithinRoot } from './project-blocks.js';
import type {
  PrototypeFileName,
  PrototypeManifest,
  PrototypeStatus,
  PrototypeTargetPageKind,
  PrototypeWorkspace,
} from './types.js';

export const PROTOTYPE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/u;
export const PROTOTYPE_CANONICAL_HTML_FILE: PrototypeFileName = 'fragment.html';
export const PROTOTYPE_ALLOWED_FILES = [
  'prototype.json',
  'fragment.html',
  'style.css',
  'script.mjs',
  'data.json',
] as const satisfies readonly PrototypeFileName[];

export const MAX_PROTOTYPE_FILE_BYTES = 128 * 1024;

const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;
const VALID_PROTOTYPE_STATUSES = new Set<PrototypeStatus>([
  'draft',
  'ready',
  'staged',
  'promoted',
  'archived',
]);
const VALID_PAGE_KINDS = new Set<PrototypeTargetPageKind>([
  'home',
  'gallery',
  'about',
  'detail-preset',
  'custom',
]);
const ALLOWED_FILES_SET = new Set<string>(PROTOTYPE_ALLOWED_FILES);

export type PrototypeStorageErrorReason =
  'invalid-id' | 'invalid-file' | 'escape' | 'file-too-large' | 'invalid-manifest';

export class PrototypeStorageError extends Error {
  readonly reason: PrototypeStorageErrorReason;

  constructor(reason: PrototypeStorageErrorReason, message: string) {
    super(message);
    this.name = 'PrototypeStorageError';
    this.reason = reason;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbsentError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }
  const code = error['code'];
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

export function isValidPrototypeId(id: string): boolean {
  if (typeof id !== 'string' || !PROTOTYPE_ID_PATTERN.test(id)) {
    return false;
  }
  if (id.includes('..') || id.includes('/') || id.includes('\\')) {
    return false;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(id)) {
    return false;
  }
  return true;
}

export function isAllowedPrototypeFileName(name: string): name is PrototypeFileName {
  return typeof name === 'string' && ALLOWED_FILES_SET.has(name);
}

function parsePrototypeManifest(raw: unknown, expectedId?: string): PrototypeManifest | null {
  if (!isRecord(raw) || raw['version'] !== 1) {
    return null;
  }
  const id = raw['id'];
  const title = raw['title'];
  const status = raw['status'];
  const targetPageKinds = raw['targetPageKinds'];
  const createdAt = raw['createdAt'];
  const updatedAt = raw['updatedAt'];
  if (
    typeof id !== 'string' ||
    !isValidPrototypeId(id) ||
    (expectedId !== undefined && id !== expectedId) ||
    typeof title !== 'string' ||
    title.trim() === '' ||
    typeof status !== 'string' ||
    !VALID_PROTOTYPE_STATUSES.has(status as PrototypeStatus) ||
    !Array.isArray(targetPageKinds) ||
    targetPageKinds.length === 0 ||
    !targetPageKinds.every(
      (kind): kind is PrototypeTargetPageKind =>
        typeof kind === 'string' && VALID_PAGE_KINDS.has(kind as PrototypeTargetPageKind),
    ) ||
    typeof createdAt !== 'string' ||
    createdAt.trim() === '' ||
    typeof updatedAt !== 'string' ||
    updatedAt.trim() === ''
  ) {
    return null;
  }

  const toneRaw = raw['tone'];
  const tone = toneRaw === 'dark' || toneRaw === 'light' ? toneRaw : undefined;
  if (toneRaw !== undefined && tone === undefined) {
    return null;
  }

  const summary = typeof raw['summary'] === 'string' ? raw['summary'] : undefined;
  const suggestedBlockId =
    typeof raw['suggestedBlockId'] === 'string' ? raw['suggestedBlockId'] : undefined;
  const suggestedVersion =
    typeof raw['suggestedVersion'] === 'string' ? raw['suggestedVersion'] : undefined;
  const sourceSessionId =
    typeof raw['sourceSessionId'] === 'string' ? raw['sourceSessionId'] : undefined;
  const promotedBlockId =
    typeof raw['promotedBlockId'] === 'string' ? raw['promotedBlockId'] : undefined;
  const promotedVersion =
    typeof raw['promotedVersion'] === 'string' ? raw['promotedVersion'] : undefined;
  const promotedProposalId =
    typeof raw['promotedProposalId'] === 'string' ? raw['promotedProposalId'] : undefined;

  return {
    version: 1,
    id,
    title,
    ...(summary === undefined ? {} : { summary }),
    status: status as PrototypeStatus,
    targetPageKinds: [...new Set(targetPageKinds)],
    ...(suggestedBlockId === undefined ? {} : { suggestedBlockId }),
    ...(suggestedVersion === undefined ? {} : { suggestedVersion }),
    ...(tone === undefined ? {} : { tone }),
    createdAt,
    updatedAt,
    ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
    ...(promotedBlockId === undefined ? {} : { promotedBlockId }),
    ...(promotedVersion === undefined ? {} : { promotedVersion }),
    ...(promotedProposalId === undefined ? {} : { promotedProposalId }),
  };
}

async function verifyExistingDirectory(
  parentReal: string,
  targetPath: string,
): Promise<string | null> {
  let info;
  try {
    info = await lstat(targetPath);
  } catch (error) {
    if (isAbsentError(error)) {
      return null;
    }
    throw error;
  }
  const resolved = await realpath(targetPath).catch((error) => {
    if (isAbsentError(error)) {
      throw new PrototypeStorageError('escape', `broken symlink at ${targetPath}`);
    }
    throw error;
  });
  if (!isPathWithinRoot(parentReal, resolved)) {
    throw new PrototypeStorageError('escape', `path escapes root: ${targetPath}`);
  }
  if (info.isSymbolicLink()) {
    const targetInfo = await stat(resolved).catch(() => null);
    if (targetInfo === null || !targetInfo.isDirectory()) {
      throw new PrototypeStorageError('escape', `unsafe symlink directory: ${targetPath}`);
    }
  } else if (!info.isDirectory()) {
    throw new PrototypeStorageError('escape', `expected directory at ${targetPath}`);
  }
  return resolved;
}

async function verifyExistingFile(parentReal: string, targetPath: string): Promise<string | null> {
  let info;
  try {
    info = await lstat(targetPath);
  } catch (error) {
    if (isAbsentError(error)) {
      return null;
    }
    throw error;
  }
  const resolved = await realpath(targetPath).catch((error) => {
    if (isAbsentError(error)) {
      throw new PrototypeStorageError('escape', `broken symlink at ${targetPath}`);
    }
    throw error;
  });
  if (!isPathWithinRoot(parentReal, resolved)) {
    throw new PrototypeStorageError('escape', `file escapes root: ${targetPath}`);
  }
  if (info.isSymbolicLink()) {
    throw new PrototypeStorageError(
      'escape',
      `symlinks are forbidden in prototypes: ${targetPath}`,
    );
  }
  if (!info.isFile()) {
    throw new PrototypeStorageError('escape', `expected regular file at ${targetPath}`);
  }
  return resolved;
}

async function resolvePrototypeBase(
  root: string,
): Promise<{ readonly projectReal: string; readonly prototypesReal: string } | null> {
  let projectReal: string;
  try {
    projectReal = await realpath(root);
  } catch (error) {
    if (isAbsentError(error)) {
      return null;
    }
    throw error;
  }
  const studioReal = await verifyExistingDirectory(projectReal, studioDirPath(projectReal));
  if (studioReal === null) {
    return null;
  }
  const prototypesReal = await verifyExistingDirectory(
    studioReal,
    aiPrototypesDirPath(projectReal),
  );
  if (prototypesReal === null) {
    return null;
  }
  return { projectReal, prototypesReal };
}

/**
 * 幂等确保 `<root>/.gitignore` 包含 `.studio/` 忽略行。
 * 已有 `.studio/`（或 `.studio`）行时保持原样；缺失时追加 `.studio/`；文件不存在时新建。
 */
export async function ensureStudioGitignore(
  root: string,
): Promise<{ readonly ensured: boolean; readonly added: boolean }> {
  const projectReal = await realpath(root);
  const gitignorePath = join(projectReal, GITIGNORE_FILE_NAME);
  const verifiedExisting = await verifyExistingFile(projectReal, gitignorePath);

  let content: string | null = null;
  if (verifiedExisting !== null) {
    content = await readFile(verifiedExisting, 'utf8');
  }

  if (content !== null) {
    const lines = content.split(/\r?\n/u);
    if (lines.some((line) => line.trim() === '.studio/' || line.trim() === '.studio')) {
      return { ensured: true, added: false };
    }
    const head = content.trimEnd();
    await writeTextAtomic(gitignorePath, head === '' ? '.studio/\n' : `${head}\n.studio/\n`);
    return { ensured: true, added: true };
  }

  await writeTextAtomic(gitignorePath, '.studio/\n');
  return { ensured: true, added: true };
}

/**
 * 容错列出 `.studio/ai-prototypes/` 下的全部原型清单（按 `updatedAt` 降序、再按 `id` 升序）。
 * 跳过非法目录名或损坏清单；若路径发生符号链接逃逸则直接跳过或拒绝。
 */
export async function listPrototypes(root: string): Promise<readonly PrototypeManifest[]> {
  const base = await resolvePrototypeBase(root);
  if (base === null) {
    return [];
  }

  let entries;
  try {
    entries = await readdir(base.prototypesReal, { withFileTypes: true });
  } catch (error) {
    if (isAbsentError(error)) {
      return [];
    }
    throw error;
  }

  const manifests: PrototypeManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) {
      continue;
    }
    if (!isValidPrototypeId(entry.name)) {
      continue;
    }
    let protoReal: string | null;
    try {
      protoReal = await verifyExistingDirectory(
        base.prototypesReal,
        join(base.prototypesReal, entry.name),
      );
    } catch {
      continue;
    }
    if (protoReal === null) {
      continue;
    }
    const manifestPath = join(protoReal, 'prototype.json');
    let manifestReal: string | null;
    try {
      manifestReal = await verifyExistingFile(protoReal, manifestPath);
    } catch {
      continue;
    }
    if (manifestReal === null) {
      continue;
    }
    try {
      const rawText = await readFile(manifestReal, 'utf8');
      const parsed = JSON.parse(stripBom(rawText)) as unknown;
      const manifest = parsePrototypeManifest(parsed, entry.name);
      if (manifest !== null) {
        manifests.push(manifest);
      }
    } catch {
      // 容错跳过损坏的 prototype.json。
    }
  }

  manifests.sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) {
      return a.updatedAt > b.updatedAt ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return manifests;
}

/**
 * 安全读取单个原型工作区；拦截非法 `protoId`、路径穿越与符号链接逃逸。
 * 若目录或 `prototype.json` 不存在返回 `null`；若存在旧版 `index.html` 且缺失 `fragment.html`，
 * 只读回退映射到 `files['fragment.html']`。
 */
export async function readPrototype(
  root: string,
  protoId: string,
): Promise<PrototypeWorkspace | null> {
  if (!isValidPrototypeId(protoId)) {
    throw new PrototypeStorageError('invalid-id', `invalid prototype id: ${protoId}`);
  }
  const base = await resolvePrototypeBase(root);
  if (base === null) {
    return null;
  }

  const protoPath = join(base.prototypesReal, protoId);
  const protoReal = await verifyExistingDirectory(base.prototypesReal, protoPath);
  if (protoReal === null) {
    return null;
  }

  const manifestFile = await verifyExistingFile(protoReal, join(protoReal, 'prototype.json'));
  if (manifestFile === null) {
    return null;
  }

  let parsedManifest: unknown;
  try {
    const manifestText = await readFile(manifestFile, 'utf8');
    parsedManifest = JSON.parse(stripBom(manifestText));
  } catch (error) {
    throw new PrototypeStorageError(
      'invalid-manifest',
      `corrupt prototype.json for ${protoId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const manifest = parsePrototypeManifest(parsedManifest, protoId);
  if (manifest === null) {
    throw new PrototypeStorageError('invalid-manifest', `invalid prototype.json for ${protoId}`);
  }

  const files: Partial<Record<PrototypeFileName, string>> = {};
  for (const fileName of PROTOTYPE_ALLOWED_FILES) {
    const resolvedFile = await verifyExistingFile(protoReal, join(protoReal, fileName));
    if (resolvedFile !== null) {
      files[fileName] = await readFile(resolvedFile, 'utf8');
    }
  }

  if (files['fragment.html'] === undefined) {
    const legacyHtml = await verifyExistingFile(protoReal, join(protoReal, 'index.html'));
    if (legacyHtml !== null) {
      files['fragment.html'] = await readFile(legacyHtml, 'utf8');
    }
  }

  return {
    manifest,
    files,
    path: protoReal,
  };
}

/**
 * 原子写入原型清单与白名单文件。
 * 强制校验 `protoId`、文件白名单、单文件 128 KB 上限、防逃逸边界，并幂等补齐 `.gitignore` 的 `.studio/`。
 */
export async function writePrototypeFiles(
  root: string,
  protoId: string,
  input: {
    readonly manifest: PrototypeManifest;
    readonly files?: Readonly<Partial<Record<PrototypeFileName, string>>>;
  },
): Promise<PrototypeWorkspace> {
  if (!isValidPrototypeId(protoId)) {
    throw new PrototypeStorageError('invalid-id', `invalid prototype id: ${protoId}`);
  }
  const manifest = parsePrototypeManifest(input.manifest, protoId);
  if (manifest === null) {
    throw new PrototypeStorageError(
      'invalid-manifest',
      `invalid prototype manifest for ${protoId}`,
    );
  }

  const manifestJson = canonicalJson(manifest);
  if (Buffer.byteLength(manifestJson, 'utf8') > MAX_PROTOTYPE_FILE_BYTES) {
    throw new PrototypeStorageError(
      'file-too-large',
      `prototype.json exceeds ${String(MAX_PROTOTYPE_FILE_BYTES)} bytes`,
    );
  }

  const validatedFiles: Array<readonly [PrototypeFileName, string]> = [];
  if (input.files !== undefined) {
    for (const [key, value] of Object.entries(input.files)) {
      if (!isAllowedPrototypeFileName(key)) {
        throw new PrototypeStorageError('invalid-file', `disallowed prototype file: ${key}`);
      }
      if (value === undefined) {
        continue;
      }
      if (typeof value !== 'string') {
        throw new PrototypeStorageError('invalid-file', `prototype file must be string: ${key}`);
      }
      if (Buffer.byteLength(value, 'utf8') > MAX_PROTOTYPE_FILE_BYTES) {
        throw new PrototypeStorageError(
          'file-too-large',
          `${key} exceeds ${String(MAX_PROTOTYPE_FILE_BYTES)} bytes`,
        );
      }
      if (key !== 'prototype.json') {
        validatedFiles.push([key, value]);
      }
    }
  }

  const projectReal = await realpath(root);
  const studioDir = studioDirPath(projectReal);
  const existingStudio = await verifyExistingDirectory(projectReal, studioDir);
  if (existingStudio === null) {
    await mkdir(studioDir, { recursive: true });
  }
  const studioReal = await verifyExistingDirectory(projectReal, studioDir);
  if (studioReal === null) {
    throw new PrototypeStorageError('escape', 'failed to resolve .studio directory');
  }

  const prototypesDir = aiPrototypesDirPath(projectReal);
  const existingPrototypes = await verifyExistingDirectory(studioReal, prototypesDir);
  if (existingPrototypes === null) {
    await mkdir(prototypesDir, { recursive: true });
  }
  const prototypesReal = await verifyExistingDirectory(studioReal, prototypesDir);
  if (prototypesReal === null) {
    throw new PrototypeStorageError('escape', 'failed to resolve .studio/ai-prototypes directory');
  }

  const protoDir = aiPrototypeDirPath(projectReal, protoId);
  const existingProto = await verifyExistingDirectory(prototypesReal, protoDir);
  if (existingProto === null) {
    await mkdir(protoDir, { recursive: true });
  }
  const protoReal = await verifyExistingDirectory(prototypesReal, protoDir);
  if (protoReal === null) {
    throw new PrototypeStorageError('escape', `failed to resolve prototype directory: ${protoId}`);
  }

  await verifyExistingFile(protoReal, join(protoReal, 'prototype.json'));
  for (const [fileName] of validatedFiles) {
    await verifyExistingFile(protoReal, join(protoReal, fileName));
  }

  await ensureStudioGitignore(projectReal);

  await writeTextAtomic(join(protoReal, 'prototype.json'), manifestJson);
  for (const [fileName, content] of validatedFiles) {
    await writeTextAtomic(join(protoReal, fileName), content);
  }

  const workspace = await readPrototype(projectReal, protoId);
  if (workspace === null) {
    throw new PrototypeStorageError('invalid-manifest', `failed to read back prototype ${protoId}`);
  }
  return workspace;
}

/**
 * 安全删除 `.studio/ai-prototypes/<protoId>`；删除前强制核验 `realpath` 仍在 `.studio/ai-prototypes/` 内。
 */
export async function deletePrototype(root: string, protoId: string): Promise<boolean> {
  if (!isValidPrototypeId(protoId)) {
    throw new PrototypeStorageError('invalid-id', `invalid prototype id: ${protoId}`);
  }
  const base = await resolvePrototypeBase(root);
  if (base === null) {
    return false;
  }

  const targetPath = join(base.prototypesReal, protoId);
  let info;
  try {
    info = await lstat(targetPath);
  } catch (error) {
    if (isAbsentError(error)) {
      return false;
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    throw new PrototypeStorageError('escape', `refusing to delete symlink prototype: ${protoId}`);
  }
  const resolved = await realpath(targetPath);
  if (!isPathWithinRoot(base.prototypesReal, resolved)) {
    throw new PrototypeStorageError('escape', `prototype path escapes root: ${protoId}`);
  }
  if (!info.isDirectory()) {
    throw new PrototypeStorageError('escape', `expected prototype directory: ${protoId}`);
  }

  await rm(resolved, { recursive: true, force: true });
  return true;
}
