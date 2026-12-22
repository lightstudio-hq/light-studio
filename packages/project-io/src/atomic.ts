/**
 * 原子写：临时文件 + `rename`。
 *
 * Windows 的 `rename` 会被杀毒/索引服务的瞬时句柄挡成 EPERM/EBUSY，这里做有界重试
 * （EPERM/EBUSY/EACCES，50ms × 5；与 ADR-0027 / D-137 的发布流水线 `renameWithRetry`
 * 同款处理）。成功路径零行为变化，持续失败仍在约 200ms 后原样抛出。
 *
 * 规格：ARCHITECTURE.md §11.4「单文件写入：临时文件 + rename（原子替换）」、
 * project-layout.md §3「写入方式必须在 `project.json` 层就定成原子替换，不做局部 patch」、
 * dev/testing.md §7.1 `F-TX-01`（内容完整、LF 落盘、无 BOM、目录里不留 `*.tmp`）与
 * `F-TX-02`（rename 之前注入异常 → 目标保持旧内容且 `*.tmp` 被清理）。
 *
 * 适用范围：锁内与锁外并发调用均可。临时文件名带进程号与随机后缀
 * （`<目标>.<pid>.<hex>.tmp`），避免同目录并发写入互相覆盖；如项目锁外写入用户级指针等场景。
 */

import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** 与目标同目录的唯一临时文件（兼容锁外并发调用，且避免跨卷退化为复制）。 */
function tempPathFor(target: string): string {
  return join(
    dirname(target),
    `${basename(target)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
  );
}

/**
 * 原子写文本：UTF-8、不加 BOM、不做换行转换。
 *
 * 失败时尽力删掉临时文件再抛出——「目录里留半个 `.tmp`」会让下一次启动误判为残留事务。
 */
export async function writeTextAtomic(target: string, content: string): Promise<void> {
  const directory = dirname(target);
  const temp = tempPathFor(target);

  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temp, content, { encoding: 'utf8' });
    await renameWithRetry(temp, target);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_RETRY_MS = 50;
const RENAME_RETRY_LIMIT = 5;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 全仓统一的 `rename` 有界重试原语（契约源自 ADR-0027 / D-137，由 `@psb/project-io` 单点导出）。
 *
 * 仅对 Windows 杀毒/索引服务的**瞬时**句柄占用错误码（`EPERM` / `EBUSY` / `EACCES`）重试：
 * 最多尝试 5 次，相邻两次之间固定等待 50ms（共 4 次等待，计划等待约 200ms，不含 `rename`
 * 本身耗时）。其余错误码立即原样抛出，达到重试上限后亦原样抛出，不掩盖真实的权限或路径问题。
 */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      if (code === null || !RETRYABLE_RENAME_CODES.has(code) || attempt >= RENAME_RETRY_LIMIT) {
        throw error;
      }
      await sleep(RENAME_RETRY_MS);
    }
  }
}

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

/** 把未知异常压成一行可读文本（只进日志/`detail`，不进用户文案）。 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
