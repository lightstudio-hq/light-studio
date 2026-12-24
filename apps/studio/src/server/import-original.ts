/**
 * 导入原件的落盘与字节校验。
 *
 * 内容寻址目录（`assets/originals/<sha256>.<ext>`）里已有的文件**不能按名字复用**：
 * 派生失败、外部改盘或旧缺陷都可能留下一个名字正确、字节不对的文件。这里在复用前
 * 实算目标文件 SHA-256，只有与索引指纹一致才复用；不一致直接拒绝，不覆盖、不让
 * 调用方写出成功索引。
 *
 * 新复制走「临时名 + rename」，复制后对临时文件实算指纹；源文件在复制期间变化时
 * 临时字节会与指纹不符，此时删临时文件并按环境失败返回。改名后再对目标实算一次，
 * 防止落盘后被外部替换。`bytes` 取实际落盘大小，不再沿用复制前源文件 `stat` 的
 * 值，避免源文件在 stat 与复制之间变化时索引字节数失真。
 */

import type { Stats } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256File } from '@psb/media';

import { ioFailure, preconditionFailure } from './state.js';
import type { StudioFailure } from './types.js';

export type OriginalCopyResult =
  | {
      readonly ok: true;
      readonly value: {
        readonly path: string;
        readonly bytes: number;
        readonly created: boolean;
      };
    }
  | StudioFailure;

type CopyFile = (source: string, destination: string) => Promise<void>;

export interface EnsureOriginalInput {
  readonly originalsDir: string;
  readonly sha256: string;
  readonly extension: string;
  readonly sourcePath: string;
  /** 失败信封里指向的原件相对路径（POSIX），由调用方按项目根计算。 */
  readonly relPath: string;
}

/**
 * 确保 `originalsDir/<sha256><extension>` 存在且字节与指纹一致。
 *
 * `copyFileImpl` 只给单测注入「复制期间源文件变化」用；产品调用不传。
 */
export async function ensureOriginal(
  input: EnsureOriginalInput,
  copyFileImpl: CopyFile = copyFile,
): Promise<OriginalCopyResult> {
  const target = join(input.originalsDir, `${input.sha256}${input.extension}`);
  try {
    await mkdir(input.originalsDir, { recursive: true });

    const existing = await statOrNull(target);
    if (existing !== null) {
      return await reuseExisting(target, existing, input.sha256, input.relPath);
    }

    const temp = join(input.originalsDir, `.${input.sha256}.importing`);
    try {
      await copyFileImpl(input.sourcePath, temp);
    } catch (error) {
      await removeQuietly(temp);
      return ioFailure(error);
    }

    let copiedHash: string;
    try {
      copiedHash = await sha256File(temp);
    } catch (error) {
      await removeQuietly(temp);
      return ioFailure(error);
    }
    if (copiedHash !== input.sha256) {
      await removeQuietly(temp);
      return ioFailure(new Error(`源文件在复制期间发生变化：${input.sourcePath}`));
    }

    try {
      await rename(temp, target);
    } catch (error) {
      await removeQuietly(temp);
      if (!isRenameCollision(error)) {
        throw error;
      }
      const raced = await statOrNull(target);
      if (raced !== null) {
        return await reuseExisting(target, raced, input.sha256, input.relPath);
      }
      throw error;
    }

    const landed = await stat(target);
    const landedHash = await sha256File(target);
    if (landedHash !== input.sha256) {
      return preconditionFailure('invalid-state', input.relPath);
    }
    return { ok: true, value: { path: target, bytes: landed.size, created: true } };
  } catch (error) {
    return ioFailure(error);
  }
}

async function reuseExisting(
  target: string,
  info: Stats,
  sha256: string,
  relPath: string,
): Promise<OriginalCopyResult> {
  if (!info.isFile()) {
    return preconditionFailure('invalid-state', relPath);
  }
  const actual = await sha256File(target);
  if (actual !== sha256) {
    return preconditionFailure('invalid-state', relPath);
  }
  return { ok: true, value: { path: target, bytes: info.size, created: false } };
}

async function statOrNull(target: string): Promise<Stats | null> {
  try {
    return await stat(target);
  } catch (error) {
    if (isMissingEntry(error)) {
      return null;
    }
    throw error;
  }
}

function isMissingEntry(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Windows 的 rename 目标已存在时可能是 EEXIST 或 EPERM；只在这两种下走“对手赢了”的复查。 */
function isRenameCollision(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EEXIST' || code === 'EPERM';
}

async function removeQuietly(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch {
    // 临时文件清理失败不改变失败结论；下一次导入会覆盖同名临时文件。
  }
}
