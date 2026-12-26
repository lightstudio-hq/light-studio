/**
 * 站点私有自定义板块目录（`<projectRoot>/blocks/`）防路径逃逸只读读取器（ADR-0093 / D-280）。
 *
 * 边界：本包属于 L2，不依赖 `@psb/templates`，返回结构兼容 `@psb/templates` 的 `ResourceSource`
 *（`rootPath` / `readFile` / `statFile` / `listDir` / `realpath`）。
 * 任何 `..`、绝对路径、反斜杠、Windows 保留设备名、控制字符或符号链接逃逸均拒绝。
 */

import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';

import { blocksDirPath } from './paths.js';

export interface ProjectBlocksReader {
  exists(): Promise<boolean>;
  rootPath(): Promise<string>;
  readFile(relativePath: string): Promise<Uint8Array | null>;
  statFile(relativePath: string): Promise<'file' | 'directory' | 'other' | null>;
  listDir(relativePath: string): Promise<string[] | null>;
  realpath(relativePath: string): Promise<string | null>;
}

const WINDOWS_RESERVED_SEGMENT_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function isAbsentError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function normalizeRootComparable(value: string): string {
  const cleaned = normalize(value).replace(/[\\/]+$/u, '');
  return process.platform === 'win32' ? cleaned.toLowerCase() : cleaned;
}

/**
 * 校验相对于 `<projectRoot>/blocks/` 的 POSIX 相对路径是否安全。
 * 返回 `null` 表示合法；否则返回内部拒绝原因。
 */
export function validateProjectBlockRelativePath(relativePath: string): string | null {
  if (relativePath === '') {
    return 'empty';
  }
  if (relativePath.includes('\\')) {
    return 'backslash';
  }
  if (relativePath.startsWith('/')) {
    return 'absolute';
  }
  if (/^[A-Za-z]:/u.test(relativePath)) {
    return 'drive';
  }
  if (/[:*?"<>|]/u.test(relativePath)) {
    return 'reserved-char';
  }
  for (const ch of relativePath) {
    if ((ch.codePointAt(0) ?? 0) < 0x20) {
      return 'reserved-char';
    }
  }
  for (const segment of relativePath.split('/')) {
    if (segment === '') {
      return 'segment';
    }
    if (segment === '.' || segment === '..') {
      return 'dot';
    }
    if (/[ .]$/u.test(segment) || WINDOWS_RESERVED_SEGMENT_RE.test(segment)) {
      return 'windows-reserved';
    }
  }
  return null;
}

/** 判断规范化后的绝对路径 `candidatePath` 是否位于 `rootPath` 内（或等于根自身）。 */
export function isPathWithinRoot(rootPath: string, candidatePath: string): boolean {
  const root = normalizeRootComparable(rootPath);
  const candidate = normalizeRootComparable(candidatePath);
  if (candidate === root) {
    return true;
  }
  return candidate.startsWith(`${root}/`) || candidate.startsWith(`${root}\\`);
}

/**
 * 创建一个绑定到 `<projectRoot>/blocks` 的防逃逸只读读取器。
 * - 若 `<projectRoot>/blocks` 不存在，返回空目录视图（不报错）；
 * - 若 `<projectRoot>/blocks` 或任一子项经符号链接指向项目根外，抛出 `Error('escape')`。
 */
export function createProjectBlocksReader(projectRoot: string): ProjectBlocksReader {
  const rawBlocksRoot = blocksDirPath(projectRoot);

  async function resolveVerifiedRoot(): Promise<string | null> {
    let projectReal: string;
    try {
      projectReal = await realpath(projectRoot);
    } catch (error) {
      if (isAbsentError(error)) {
        return null;
      }
      throw error;
    }

    let rootInfo;
    try {
      rootInfo = await lstat(rawBlocksRoot);
    } catch (error) {
      if (isAbsentError(error)) {
        return null;
      }
      throw error;
    }

    let blocksReal: string;
    try {
      blocksReal = await realpath(rawBlocksRoot);
    } catch (error) {
      if (isAbsentError(error)) {
        return null;
      }
      throw error;
    }

    if (rootInfo.isSymbolicLink()) {
      throw new Error('escape');
    }
    if (!isPathWithinRoot(projectReal, blocksReal)) {
      throw new Error('escape');
    }
    const comparable = (value: string): string =>
      process.platform === 'win32' ? value.toLowerCase() : value;
    if (comparable(blocksReal) === comparable(projectReal)) {
      throw new Error('escape');
    }
    if (!rootInfo.isDirectory()) {
      throw new Error('not-file');
    }

    return blocksReal;
  }

  async function resolveSafeTarget(
    relativePath: string,
    allowEmpty = false,
  ): Promise<{ readonly blocksReal: string; readonly targetPath: string } | null> {
    if (!(allowEmpty && relativePath === '')) {
      if (validateProjectBlockRelativePath(relativePath) !== null) {
        throw new Error('escape');
      }
    }
    const blocksReal = await resolveVerifiedRoot();
    if (blocksReal === null) {
      return null;
    }
    const targetPath =
      relativePath === '' ? blocksReal : join(blocksReal, ...relativePath.split('/'));
    if (!isPathWithinRoot(blocksReal, targetPath)) {
      throw new Error('escape');
    }
    return { blocksReal, targetPath };
  }

  async function verifyExistingTarget(
    blocksReal: string,
    targetPath: string,
  ): Promise<string | null> {
    let resolved: string;
    try {
      resolved = await realpath(targetPath);
    } catch (error) {
      if (isAbsentError(error)) {
        return null;
      }
      throw error;
    }
    if (!isPathWithinRoot(blocksReal, resolved)) {
      throw new Error('escape');
    }
    return resolved;
  }

  return {
    async exists() {
      return (await resolveVerifiedRoot()) !== null;
    },

    async rootPath() {
      const blocksReal = await resolveVerifiedRoot();
      if (blocksReal !== null) {
        return blocksReal;
      }
      const projectReal = await realpath(projectRoot).catch(() => projectRoot);
      return blocksDirPath(projectReal);
    },

    async readFile(relativePath) {
      const target = await resolveSafeTarget(relativePath, false);
      if (target === null) {
        return null;
      }
      const resolved = await verifyExistingTarget(target.blocksReal, target.targetPath);
      if (resolved === null) {
        return null;
      }
      const info = await stat(resolved).catch((error) => {
        if (isAbsentError(error)) return null;
        throw error;
      });
      if (info === null) {
        return null;
      }
      if (!info.isFile()) {
        throw new Error('not-file');
      }
      return new Uint8Array(await readFile(resolved));
    },

    async statFile(relativePath) {
      const target = await resolveSafeTarget(relativePath, true);
      if (target === null) {
        return null;
      }
      const resolved = await verifyExistingTarget(target.blocksReal, target.targetPath);
      if (resolved === null) {
        return null;
      }
      const info = await stat(resolved).catch((error) => {
        if (isAbsentError(error)) return null;
        throw error;
      });
      if (info === null) {
        return null;
      }
      return info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other';
    },

    async listDir(relativePath) {
      const target = await resolveSafeTarget(relativePath, true);
      if (target === null) {
        return null;
      }
      const resolved = await verifyExistingTarget(target.blocksReal, target.targetPath);
      if (resolved === null) {
        return null;
      }
      const entries = await readdir(resolved).catch((error) => {
        if (isAbsentError(error)) return null;
        throw error;
      });
      return entries === null
        ? null
        : entries.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    },

    async realpath(relativePath) {
      const target = await resolveSafeTarget(relativePath, true);
      if (target === null) {
        return null;
      }
      return verifyExistingTarget(target.blocksReal, target.targetPath);
    },
  };
}
