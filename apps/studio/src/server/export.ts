/**
 * POST /api/export —— 同步直回的 zip 导出（studio-http.md §3，ADR-0050 / D-189；
 * v2 放行语义 ADR-0085 / D-240）。
 *
 * 域文件形态与 template.ts / publish.ts 一致：routes.ts 从 StudioService 的公开成员
 * （appVersion / importDeps.now / importDeps.newId / productionStyleFamilyRoots）拼
 * 参数进来，本文件不碰服务内部。与 state.ts 的 startBuild / startPublish 相比只有
 * 两点不同——
 * - **同步直回**：zip 只读打包 dist/（典型站秒级、无进度语义），不进 runner、不发 SSE；
 * - **不取 `.lock`**（同 `psb export`，skill-commands.md §7：zip 是产物不是项目文件）。
 *
 * 复用 `@psb/skill-cli` 的 `runExport` 是硬要求（ADR-0050 §2.2：命令行与按钮共用同一
 * 实现）。CommandContext 在此就地组装：`systemDeps` 是 skill-cli 公开的**生产依赖工厂**，
 * now / newId / appVersion 从 service 的注入原样透传（时钟同源，测试的固定时钟才生效）；
 * `productionStyleFamilyRoots` 显式透传（与 compositions.ts / state.ts 同口径）——
 * v2 导出的新鲜度复核要经 `loadBlockSource` 装载受控族，输入必须与 CLI 侧一致；
 * `runExport` 只消费 ctx.cwd（`--out` 相对路径才用它，本文件恒传绝对路径——已知坑：
 * 相对输出按 cwd 解析）、deps.now（zip 内 DOS 时间戳）与 deps.stderr（quiet 下不用）。
 *
 * 输出路径（ADR-0050 §2.2）：`<project>/exports/site-<yyyyMMdd-HHmmss>.zip`，本地时间
 * （Date 的本地字段，不是 toISOString——那是 UTC）；`exports/` 不存在先递归创建；
 * 同名冲突加 `-2`、`-3`… 序号永不覆盖——`runExport` 的 `--out` 已存在即 usage 的 CLI
 * 语义原样保留，唯一名字由本文件先算好再传入。
 *
 * ADR-0085 / D-240 的两处界面侧义务：
 * - **拒绝路径清理空 `exports/` 目录**（仅当目录存在且为空才删；绝不删既有文件与
 *   非空目录——usage「目标已被占」语义保持）；
 * - **成功后幂等补 `.gitignore` 的 `exports/` 行**（履行 project-layout.md:72 与
 *   ADR-0050 的既有契约，仿 `ensureTrashGitignoreLine` 范式：已有行不动、没有追加、
 *   文件不存在新建，原子写入；失败不遮掩导出成功，但不标榜补行成功）。
 */

import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { runExport, systemDeps, type CommandContext } from '@psb/skill-cli';
import { writeTextAtomic } from '@psb/project-io';

import { failureOf, ioFailure, type ServiceResult } from './state.js';

/** 成功载荷（studio-http.md §3 /api/export 行）：`out` 是导出文件的**绝对路径**。 */
export interface ExportZipValue {
  readonly out: string;
  readonly files: number;
  readonly bytes: number;
}

/** routes.ts 从 StudioService 公开成员拼的注入面（时钟 / id / 版本与保存链同源）。 */
export interface ExportZipOptions {
  readonly appVersion: string;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
}

/**
 * 导出当前项目的 dist/ 为 zip，落到 `<root>/exports/`。
 *
 * 失败信封是 `runExport` 的 `Failure` 经 failureOf **零加工透传**（dist 缺失 →
 * precondition / dist-missing，reason 与 CLI 一致、文案共用）。写盘失败可能留半个
 * zip——除 usage（`--out` 已存在，删了就是删既存文件）外尽力清理半成品；清理失败
 * 不遮掩业务失败。拒绝路径再尽力清理本次创建的空 `exports/` 目录（ADR-0085）。
 */
export async function exportSiteZip(
  root: string,
  options: ExportZipOptions,
): Promise<ServiceResult<ExportZipValue>> {
  const exportsDir = join(root, 'exports');
  let outPath: string;
  try {
    await mkdir(exportsDir, { recursive: true });
    outPath = await nextExportPath(exportsDir, stampOf(options.now()));
  } catch (error) {
    return ioFailure(error);
  }

  const outcome = await runExport(commandContext(options), {
    global: { root, waitSeconds: 0, noCommit: true, quiet: true },
    exportArgs: { out: outPath },
  });

  const value = outcome.value;
  if (isExportValue(value)) {
    // 成功后幂等补 `.gitignore` 的 `exports/` 行（ADR-0085 §2-5，project-layout.md:72）。
    // 失败不影响导出结果本身（zip 已落盘），但如实不声称补行成功。
    try {
      await ensureExportsGitignoreLine(root);
    } catch {
      // 尽力而为：补不上行时保留成功信封（zip 不入 Git 的兜底由既有纪律约束）。
    }
    return { ok: true, value };
  }
  if (outcome.failure !== undefined) {
    if (outcome.failure.errorKind !== 'usage') {
      // 写盘失败的半成品清理（ADR-0050 §2.2）；usage 是「目标已被占」——绝不能删。
      try {
        await rm(outPath, { force: true });
      } catch {
        // 尽力而为：删不掉（磁盘满 / 句柄滞留）时保留原失败信封，不加第二层错误。
      }
    }
    // ADR-0085：拒绝路径清理空 exports/ 目录（本次 mkdir 的残留；非空 = 用户既有
    // 产物在场，绝不删）。
    try {
      await removeDirIfEmpty(exportsDir);
    } catch {
      // 尽力而为：清理失败不遮掩业务失败。
    }
    return failureOf(outcome.failure);
  }
  return failureOf({ errorKind: 'internal', params: { stage: 'export' } });
}

/** `site-<stamp>.zip` 被占就往后找 `site-<stamp>-2.zip`、`-3`…（stat 探测到空位）。 */
async function nextExportPath(exportsDir: string, stamp: string): Promise<string> {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : `-${String(n)}`;
    const candidate = join(exportsDir, `site-${stamp}${suffix}.zip`);
    try {
      await stat(candidate);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return candidate;
      }
      throw error;
    }
  }
}

/** 本地时间的 yyyyMMdd-HHmmss（不用 toISOString——那是 UTC，文件名会漂移一小时带）。 */
function stampOf(now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return (
    `${String(now.getFullYear()).padStart(4, '0')}${two(now.getMonth() + 1)}${two(now.getDate())}` +
    `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
  );
}

function commandContext(options: ExportZipOptions): CommandContext {
  return {
    cwd: process.cwd(),
    deps: systemDeps({
      appVersion: options.appVersion,
      now: options.now,
      newId: options.newId,
      ...(options.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
      ...(options.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: options.runtimeVendorRoots }),
      // stdout/stderr 是 CLI 的机器接口；与 state.ts 同一口径——服务层一律吞掉。
      stdout: () => {},
      stderr: () => {},
    }),
    json: true,
  };
}

/** 仅当目录存在且为空才删（ADR-0085：拒绝路径清理 exports/ 残留，不动既有产物）。 */
async function removeDirIfEmpty(dir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return; // 目录不存在：无事可做。
    }
    throw error;
  }
  if (entries.length === 0) {
    // recursive: fs.rm 删目录必须递归（空目录同样，缺了抛 ERR_FS_EISDIR）；
    // maxRetries：Windows 上刚 mkdir 的目录立即删可能被杀软/句柄延迟短暂锁住
    //（与 helpers 的 removeDir 同款惯例），失败会留下空目录污染拒绝路径。
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
}

/**
 * 幂等补 `.gitignore` 的 `exports/` 行（project-layout.md:72 / ADR-0050 §2.2；
 * ADR-0085 §2-5 的 Studio 侧履行）：已有该行（trim 后精确匹配）不动；没有就追加；
 * 文件不存在新建只含该行的文件。原子写入。
 */
async function ensureExportsGitignoreLine(root: string): Promise<boolean> {
  const file = join(root, '.gitignore');
  let content: string | null = null;
  try {
    content = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  if (content !== null) {
    if (content.split(/\r?\n/u).some((line) => line.trim() === 'exports/')) {
      return false;
    }
    // 原文件可能没有尾换行：先收掉尾部空白再接，保证追加后恰好一行 `exports/`。
    const head = content.trimEnd();
    await writeTextAtomic(file, head === '' ? 'exports/\n' : `${head}\nexports/\n`);
    return true;
  }
  await writeTextAtomic(file, 'exports/\n');
  return true;
}

function isExportValue(value: unknown): value is ExportZipValue {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record['out'] === 'string' &&
    typeof record['files'] === 'number' &&
    typeof record['bytes'] === 'number'
  );
}
