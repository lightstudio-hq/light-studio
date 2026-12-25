/**
 * 项目原片路径归一化与防逃逸校验原语（`assets/originals/` 唯一安全解析入口）。
 *
 * 边界：本包属于 L2，只依赖 Node 内置模块与同包 `paths.ts` / `project-blocks.ts`，
 * 不依赖 `@psb/media`。所有读取 `Asset.originalPath` 的调用方（Studio、skill-cli、
 * MCP 工具、回收站）均必须先经本模块完成 `lstat` 符号链接链拦截与 `realpath` 围栏校验。
 */

import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { errorMessage } from './atomic.js';
import { originalsDirPath } from './paths.js';
import { isPathWithinRoot } from './project-blocks.js';

export type SafeOriginalPathFailureReason =
  'invalid-path' | 'path-escape' | 'missing' | 'not-file' | 'unreadable';

export type SafeOriginalPathResult =
  | {
      readonly ok: true;
      readonly normalized: string;
      readonly absPath: string;
      readonly realPath: string;
    }
  | {
      readonly ok: false;
      readonly reason: SafeOriginalPathFailureReason;
      readonly detail?: string;
    };

function isAbsentError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * 校验并归一化 `Asset.originalPath`，要求严格为 `assets/originals/<...>` 相对 POSIX 路径，
 * 不含 NUL、盘符、绝对路径或空段 / `.` / `..`。
 */
export function normalizeOriginalRelativePath(rawPath: string): string | null {
  if (typeof rawPath !== 'string' || rawPath.trim() === '' || rawPath.includes('\0')) {
    return null;
  }
  const posix = rawPath.replace(/\\/gu, '/');
  if (posix.startsWith('/') || isAbsolute(rawPath) || /^[A-Za-z]:/u.test(posix)) {
    return null;
  }
  const segments = posix.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return null;
  }
  if (segments.length < 3 || segments[0] !== 'assets' || segments[1] !== 'originals') {
    return null;
  }
  return segments.join('/');
}

/**
 * 严格解析项目内原片路径：
 * 1. 归一化并限定落在 `assets/originals/` 内；
 * 2. 逐级 `lstat` 拒绝路径链中任一符号链接；
 * 3. 要求目标是普通文件，且 `realpath` 严格位于 `realpath(assets/originals)` 之内。
 */
export async function resolveSafeOriginalPath(
  root: string,
  rawPath: string,
): Promise<SafeOriginalPathResult> {
  const normalized = normalizeOriginalRelativePath(rawPath);
  if (normalized === null) {
    return { ok: false, reason: 'invalid-path', detail: 'invalid originalPath' };
  }
  const segments = normalized.split('/');
  let current = root;
  for (let idx = 0; idx < segments.length; idx += 1) {
    current = join(current, segments[idx]!);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        return { ok: false, reason: 'path-escape', detail: 'symlink in originalPath chain' };
      }
      if (idx === segments.length - 1 && !info.isFile()) {
        return { ok: false, reason: 'not-file', detail: 'original path is not a regular file' };
      }
    } catch (error) {
      if (isAbsentError(error)) {
        return { ok: false, reason: 'missing' };
      }
      return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
    }
  }

  let originalsReal: string;
  let realPath: string;
  try {
    originalsReal = await realpath(originalsDirPath(root));
    realPath = await realpath(current);
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: false, reason: 'missing' };
    }
    return { ok: false, reason: 'unreadable', detail: errorMessage(error) };
  }

  if (!isPathWithinRoot(originalsReal, realPath) || samePath(originalsReal, realPath)) {
    return {
      ok: false,
      reason: 'path-escape',
      detail: 'resolved original escapes assets/originals',
    };
  }

  return { ok: true, normalized, absPath: current, realPath };
}
