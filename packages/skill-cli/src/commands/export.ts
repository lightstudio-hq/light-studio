/**
 * `psb export` —— 打包既有 `dist/` 为 zip（ADR-0037 §2.3 ⑬）。
 *
 * 产品边界（规划清单 §4-2）：**不是代部署**——不联网、不要账号、不产生「已上线」状态，
 * 出口只能是用户手里的 zip 文件。所以本命令：
 * - **不构建**：`dist/` 缺失就是 `precondition: 'dist-missing'`（退出码 2），绝不顺手构建；
 * - **不取锁、不写项目内容文件、不产生 Git 记录**（skill-commands.md §7：zip 是产物不是
 *   项目文件，不入 Git）；
 * - `--out` 已存在即 `usage`（退出码 2），不静默覆盖。
 *
 * v2 口径（ADR-0085 / D-240，唯一服务版本=ADR-0081 的 schemaVersion=2）：
 * - **版本门**：仅 `schemaVersion=2` 放行；v1/未知/未来版本给 `version` 信封退 6
 *   （与 D-234 的 `content` 命令同口径）；`project.json` 存在但读不出版本按
 *   `precondition/invalid-state` 退 2——连版本都读不出的项目，其产物不能被证明
 *   来自最后一次保存。
 * - **只打包正式产物目录**（build-output.md §15.2）：`dist/` 下非点开头的一级目录为
 *   语言目录候选，须含 `site-manifest.json` 且 `schemaVersion=2` 且 `purpose=production`；
 *   零个正式目录（只有 `.preview/`、`.trash/`、`.staging/` 残留）即 `dist-missing`。
 *   `dist/build-index.json` 与全部点开头条目不进包——预览缓存与回收区不冒充正式导出。
 *   是否含 `publish-record.json` / `dist/.trash` 的边角（ADR-0037 §6 第 4 条，头注释
 *   旧稿误写 §8.4 已勘误）：正式语言目录如有 `publish-record.json`，随该目录一起打包；
 *   `.trash` 不进包。CLI 侧不写 `.gitignore`（项目文件纪律），该行归属仍开放。
 * - **打包前复核新鲜度**：只读重算五 scope 指纹与各正式语言目录 manifest 的
 *   `sourceFingerprints` 逐项比对（`computeSourceFingerprints`/`computeBlockPageFreshness`
 *   唯一实现），不 fresh 即 `precondition/invalid-state`——不给旧产物贴新标签，用户
 *   先重新正式构建再导出。
 */

import { open, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import {
  LATEST_SCHEMA_VERSION,
  isProjectRoot,
  readProjectDocument,
  readSchemaVersion,
} from '@psb/project-io';

import type { ExportArgs, GlobalArgs } from '../args.js';
import {
  DIST_DIR,
  envFailure,
  firstManifestEntryMismatch,
  formalLocaleDirectories,
  verifyFormalFreshness,
} from '../export-artifact.js';
import { preconditionError, usageError, versionError } from '../errors.js';
import { buildCloudflareHeaders, buildMultiLocaleGatewayHtml } from '../export-scaffold.js';
import {
  assertSafeZipEntryName,
  dosDateTimeOf,
  writeZipToHandle,
  type ZipStreamSource,
} from '../zip.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

export async function runExport(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly exportArgs: ExportArgs },
): Promise<CommandOutcome> {
  const root = input.global.root;

  // 只读前置：项目根与版本门照走（§3.1 通用前提：除 init 外要求 project.json 存在），
  // 但不取锁——export 不写项目里的任何东西。
  if (!(await isProjectRoot(root))) {
    return failed(preconditionError('not-a-project', root));
  }
  const found = await readSchemaVersion(root);
  if (found === null) {
    // project.json 在、但读不出 schemaVersion（坏 JSON / 缺字段）：ADR-0085 §2-1，
    // 原实现「读不出版本照打」作废。
    return failed(preconditionError('invalid-state', 'project.json'));
  }
  if (found !== LATEST_SCHEMA_VERSION) {
    // v1（found=1）与未知/未来版本（found>2）同门拒绝，对齐 D-234 content 口径。
    return failed(versionError({ found, supported: LATEST_SCHEMA_VERSION }));
  }
  const projectDoc = await readProjectDocument(root);
  if (!projectDoc.ok || projectDoc.value.kind !== 'v2') {
    return failed(preconditionError('invalid-state', 'project.json'));
  }
  const project = projectDoc.value.value;

  const distRoot = join(root, DIST_DIR);
  let distStat;
  try {
    distStat = await stat(distRoot);
  } catch {
    return failed(preconditionError('dist-missing', DIST_DIR));
  }
  if (!distStat.isDirectory()) {
    return failed(preconditionError('invalid-state', DIST_DIR));
  }

  // —— 正式产物判定（只读）：非点开头一级目录且含 production v2 manifest ——
  const formal = await formalLocaleDirectories(distRoot, project.site.locales);
  if (!formal.ok) {
    return failed(formal.failure);
  }
  if (formal.locales.length === 0) {
    // 只有 .preview / .trash / .staging 残留或空目录：没有正式产物可导。
    return failed(preconditionError('dist-missing', DIST_DIR));
  }

  // `--out` 相对路径按 cwd 解析：§3.1 只对 `--root` 定义「相对项目根」，
  // 输出文件是用户手边的产物，跟随执行目录更符合直觉。
  const outPath = isAbsoluteOut(ctx.cwd, input.exportArgs.out);
  try {
    await stat(outPath);
    return failed(
      usageError({
        arg: '--out',
        expected: '不存在的输出路径（不静默覆盖）',
        received: input.exportArgs.out,
      }),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return failed(envFailure(error));
    }
  }

  // —— 产物新鲜度（只读，不写盘）：按与构建相同的账本口径重算 manifest 指纹 ——
  // manifest.sourceFingerprints 是**页面依赖账本**（finalizeBlockManifest 从各页
  // resolved.dependencies.entries 投影，含 project/site 等虚拟键）的指纹，不是
  // loadBlockSource 全量 sourceFiles 的投影——所以这里的重算必须走
  // `planBlockLocale`（同一实现、同一账本口径、不落盘），逐 locale 与 dist 里的
  // manifest 逐项比对；不等即拒绝（precondition/invalid-state，path 用 POSIX 形式
  // 跨平台一致），用户先重新正式构建再导出。当前源码本身构建不了（plan 失败）按
  // 原样透传失败：构建不了的项目同样不能证明产物来自最后一次保存。
  const freshnessFailure = await verifyFormalFreshness(root, ctx, formal.locales);
  if (freshnessFailure !== null) return failed(freshnessFailure);

  // —— 写 ZIP 之前的清单逐项复核（缺口1 收口）：新鲜度只证明「源码 ↔ 清单」一致，
  // 不证明 dist 盘面完整——盘面上被页面绑定的照片被删除或字节损坏时，旧实现照样把
  // 缺文件/坏字节的包当成功交付（红证：closure/10-red）。这里按各正式语言目录清单
  // **自己声明**的产物（pages[].path、assets[].files[].path、resources[].path）逐项
  // 核对：文件在盘上真实存在、`sha256Hex`（与构建同一实现）与清单值一致。清单口径
  // 不变、构建实现不变——只加核对；任何缺失或不一致即按既有拒绝语义
  // （precondition/invalid-state）拒绝，不产出 ZIP、不产生成功记录。
  for (const formalLocale of formal.locales) {
    const mismatch = await firstManifestEntryMismatch(
      join(distRoot, formalLocale.locale),
      formalLocale.manifest,
    );
    if (mismatch !== null) {
      return failed(
        preconditionError(
          'invalid-state',
          `${DIST_DIR}/${formalLocale.locale}/${mismatch.path.replaceAll(sep, '/')}`,
        ),
      );
    }
  }

  // —— 收集正式语言目录下的全部文件（单语言扁平铺根；多语言按 site.locales 排序保留语言目录并生成根网关，ADR-0105）——
  const isSingleLocaleFlat = formal.locales.length === 1 && project.site.locales.length === 1;
  const localeOrder = new Map(project.site.locales.map((loc, index) => [loc, index]));
  const sortedFormal = [...formal.locales].sort((left, right) => {
    const li = localeOrder.get(left.locale) ?? Number.MAX_SAFE_INTEGER;
    const ri = localeOrder.get(right.locale) ?? Number.MAX_SAFE_INTEGER;
    return li !== ri ? li - ri : left.locale.localeCompare(right.locale);
  });

  const files: { name: string; path: string }[] = [];
  if (isSingleLocaleFlat) {
    await walk(join(distRoot, sortedFormal[0]!.locale), '', files);
  } else {
    for (const formalLocale of sortedFormal) {
      await walk(join(distRoot, formalLocale.locale), formalLocale.locale, files);
    }
  }

  const { dosDate, dosTime } = dosDateTimeOf(ctx.deps.now());
  const sources: ZipStreamSource[] = [];
  const entryNames = new Set<string>();
  for (const file of files) {
    sources.push({
      name: file.name,
      readData: async () => new Uint8Array(await readFile(file.path)),
      dosDate,
      dosTime,
    });
    entryNames.add(file.name);
  }

  const addScaffoldEntry = (name: string, content: string | Uint8Array): void => {
    if (entryNames.has(name)) {
      return;
    }
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    sources.push({
      name,
      readData: () => Promise.resolve(data),
      dosDate,
      dosTime,
    });
    entryNames.add(name);
  };

  if (isSingleLocaleFlat) {
    addScaffoldEntry('.nojekyll', new Uint8Array(0));
    addScaffoldEntry('_headers', buildCloudflareHeaders('single-flat'));
  } else {
    const defaultLocale = sortedFormal.some((l) => l.locale === project.site.sourceLocale)
      ? project.site.sourceLocale
      : sortedFormal[0]!.locale;
    addScaffoldEntry(
      'index.html',
      buildMultiLocaleGatewayHtml({
        siteName: project.site.name,
        defaultLocale,
        locales: sortedFormal.map((l) => l.locale),
        ...(project.site.theme?.palette === undefined
          ? {}
          : { palette: project.site.theme.palette }),
      }),
    );
    addScaffoldEntry('.nojekyll', new Uint8Array(0));
    addScaffoldEntry('_headers', buildCloudflareHeaders('multi-locale'));
    addScaffoldEntry('robots.txt', 'User-agent: *\nAllow: /\n');
  }

  try {
    if (sources.length > 0xffff) {
      throw new Error('zip: too many entries');
    }
    for (const source of sources) {
      assertSafeZipEntryName(source.name);
    }
  } catch (error) {
    return failed(envFailure(error));
  }

  // —— 最终落盘（缺口2 收口）：原子且绝不覆盖。`--out` 预检与真正写盘之间可能有
  // 另一位写入者真实占用目标路径——`writeFile`（flag 'w'）会静默截断覆盖他人文件
  // （红证：closure/20-red-overwrite）。这里以 `wx`（独占创建）落盘：目标在写入
  // 那一刻已被占用即按既有 `--out` 已占用语义拒绝（usage），他人字节原样；写失败
  // 的清理只删除**自己以 wx 创建**的残片，绝不删除他人的文件与他人的锁。
  let fd;
  try {
    fd = await open(outPath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return failed(
        usageError({
          arg: '--out',
          expected: '不存在的输出路径（不静默覆盖）',
          received: input.exportArgs.out,
        }),
      );
    }
    return failed(envFailure(error));
  }
  let archive: { readonly entries: number; readonly bytes: number };
  try {
    archive = await writeZipToHandle(fd, sources);
  } catch (error) {
    await fd.close().catch(() => undefined);
    // 只清理自己创建的残片：此刻 fd 由本进程以 wx 创建成功，目标属于本写入者。
    await unlink(outPath).catch(() => undefined);
    return failed(envFailure(error));
  }
  await fd.close().catch(() => undefined);

  if (!input.global.quiet) {
    ctx.deps.stderr(`psb: export：${archive.entries} 个文件 → ${input.exportArgs.out}\n`);
  }
  return succeeded({
    out: input.exportArgs.out,
    files: archive.entries,
    bytes: archive.bytes,
  });
}

async function walk(
  dir: string,
  prefix: string,
  out: { name: string; path: string }[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(dir, entry.name);
    const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await walk(absolute, name, out);
    } else if (entry.isFile()) {
      out.push({ name, path: absolute });
    }
  }
}

/** `--out` 相对路径按 cwd 解析（`--root` 才按项目根；§3.1 只对 `--root` 做绝对化）。 */
function isAbsoluteOut(cwd: string, raw: string): string {
  return resolve(cwd, raw);
}
