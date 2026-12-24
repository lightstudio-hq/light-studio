/**
 * 素材导入（studio-http.md §3 的 `/api/import/scan` 与 `/api/import/apply`）。
 *
 * scan 只读：列出目录里扩展名命中的图片，能读出元数据的才进候选（候选必须带
 * 尺寸与 mime，而 readImageMeta 读不出的文件——avif、损坏文件——本来就进不了
 * assets.json 的 `Asset.mime` 数据模型）；`total` 仍按扩展名命中数计，界面据此
 * 能看出「有文件被过滤掉了」。重复标记读项目现状 `content/assets.json`，是
 * 建议性的（scan 不在锁内）；apply 在锁内全部重验。
 *
 * apply 走 `.lock`（与 save 同款 `withWriteLock`，一次命令一把锁）：读现状 →
 * 逐个文件重算 sha256 / 尺寸 → 复制原件到 `assets/originals/<sha256>.<ext>` →
 * AssetSchema 校验后整份重写 `content/assets.json` → 只提交这份索引的正式历史。
 * 当前范围**只导照片**，导入不建作品（W16 F1-02 Stage B 返修；ADR-0084 / D-235）。
 * 文本走 project-io 的原子写；原件落盘与字节校验见 `import-original.ts`。
 */

import { readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Dirent } from 'node:fs';

import {
  AssetSchema,
  effectiveAssetDimensions,
  type Asset,
  type ParamItem,
} from '@psb/core-schema';
import {
  MediaError,
  createWorkerPool,
  extractAmbientColors,
  extractImageExif,
  planVariants,
  readImageMeta,
  renderVariants,
  sha256File,
} from '@psb/media';
import type { ImageMeta, MediaWorkerPool, VariantPlan, VariantProtectionConfig } from '@psb/media';
import {
  formatCommitMessage,
  gitCommitPathsIsolated,
  gitPreflightIsolatedCommit,
  GitIsolatedCommitError,
} from '@psb/git-service';
import {
  assetsIndexFilePath,
  canonicalJson,
  originalsDirPath,
  publicDirPath,
  readProjectDocument,
  writeTextAtomic,
} from '@psb/project-io';
import {
  loadContentTolerant,
  reconcilePendingHistory,
  resolveProjectAssetProtection,
  withWriteLock,
  writePendingHistory,
} from '@psb/skill-cli';

import {
  failureOf,
  ioFailure,
  preconditionFailure,
  schemaFailure,
  usageFailureOf,
} from './state.js';
import { ensureOriginal } from './import-original.js';
import type { StudioFailure } from './types.js';

export type ImportResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

/** scan 的候选行（studio-http.md §3 的 ImportCandidate）。 */
export interface ImportCandidate {
  readonly path: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly duplicateOf: string | null;
}

export interface ImportScanValue {
  readonly directory: string;
  readonly candidates: readonly ImportCandidate[];
  readonly total: number;
}

export interface ImportedAsset {
  readonly assetId: string;
  readonly sha256: string;
  readonly originalPath: string;
  /** 冻结契约保留该字段；当前只导照片，恒为 null（ADR-0084 / D-235）。 */
  workId: string | null;
}

export type ImportSkipReason = 'unsupported' | 'missing' | 'duplicate';

export interface ImportApplyValue {
  readonly imported: readonly ImportedAsset[];
  readonly skipped: readonly { readonly path: string; readonly reason: ImportSkipReason }[];
}

/** apply 需要的注入点（StudioService.importDeps 按结构提供）。 */
export interface ImportDeps {
  readonly appVersion: string;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly onFilesWritten: (paths: readonly string[]) => void;
  /**
   * 生产样式族目录（ADR-0087 / D-243）：set-home 的板块兼容预校验按站点样式族
   * 的 block manifest 判据执行，与 compositions/export 同源透传；缺省为空数组
   * ——此时家族目录定位不到，预校验按「无法证明兼容」拒绝（宁可拒绝不放行）。
   */
  readonly productionStyleFamilyRoots?: readonly string[];
}

/** 扫描/导入只认这些扩展名（任务口径）；能否进数据模型由 readImageMeta 与 schema 再把关。 */
const IMPORTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
  '.dng',
  '.cr2',
  '.cr3',
  '.nef',
  '.arw',
  '.raf',
  '.orf',
  '.rw2',
]);

/** `Asset.mime` 的枚举值（data-model.md §4 及 §13）；键是 readImageMeta 的 ImageFormat。 */
const FORMAT_MIME: Readonly<Record<ImageMeta['format'], Asset['mime']>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  tiff: 'image/tiff',
  heic: 'image/heic',
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  cr3: 'image/x-canon-cr3',
  nef: 'image/x-nikon-nef',
  arw: 'image/x-sony-arw',
  raf: 'image/x-fuji-raf',
  orf: 'image/x-olympus-orf',
  rw2: 'image/x-panasonic-rw2',
};

/** 扫描目录：默认只看直接子文件；`recursive: true` 时安全递归子目录（跳过符号链接与循环）。 */
export async function scanDirectory(
  root: string | null,
  input: { directory: string; recursive?: boolean },
): Promise<ImportResult<ImportScanValue>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }
  if (input.directory.length === 0) {
    return usageFailureOf('directory', 'string', '(empty)');
  }
  const directory = resolve(input.directory);
  const recursive = input.recursive === true;
  let initialEntries: Dirent[];
  try {
    initialEntries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isMissingEntry(error) || isWrongType(error)) {
      return usageFailureOf('directory', '存在的目录', input.directory);
    }
    return ioFailure(error);
  }

  const knownSha = await readKnownShaMap(root);
  const candidates: ImportCandidate[] = [];
  let total = 0;

  if (!recursive) {
    for (const entry of initialEntries) {
      if (!entry.isFile() || !IMPORTABLE_EXTENSIONS.has(extensionOf(entry.name))) {
        continue;
      }
      total += 1;
      const absPath = join(directory, entry.name);
      const candidate = await describeCandidate(absPath, entry.name);
      if (candidate === null) {
        continue; // 元数据读不出（损坏文件）：计数但不进候选，apply 也进不去
      }
      candidates.push({ ...candidate, duplicateOf: knownSha.get(candidate.sha256) ?? null });
    }
  } else {
    const visitedDirs = new Set<string>();
    const queue: string[] = [directory];
    while (queue.length > 0) {
      const currentDir = queue.shift()!;
      const realDir = await realpath(currentDir).catch(() => currentDir);
      if (visitedDirs.has(realDir)) {
        continue;
      }
      visitedDirs.add(realDir);
      const entries =
        currentDir === directory
          ? initialEntries
          : await readdir(currentDir, { withFileTypes: true }).catch(() => []);
      const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name, 'en'));
      for (const entry of sorted) {
        if (entry.isSymbolicLink()) {
          continue;
        }
        const absPath = join(currentDir, entry.name);
        if (entry.isDirectory()) {
          queue.push(absPath);
          continue;
        }
        if (!entry.isFile() || !IMPORTABLE_EXTENSIONS.has(extensionOf(entry.name))) {
          continue;
        }
        total += 1;
        const candidate = await describeCandidate(absPath, entry.name);
        if (candidate === null) {
          continue;
        }
        candidates.push({ ...candidate, duplicateOf: knownSha.get(candidate.sha256) ?? null });
      }
    }
  }

  candidates.sort((left, right) =>
    toPosix(relative(directory, left.path)).localeCompare(
      toPosix(relative(directory, right.path)),
      'en',
    ),
  );
  return { ok: true, value: { directory, candidates, total } };
}

async function describeCandidate(
  absPath: string,
  fileName: string,
): Promise<Omit<ImportCandidate, 'duplicateOf'> | null> {
  try {
    const [fileStat, sha256, meta] = await Promise.all([
      stat(absPath),
      sha256File(absPath),
      readImageMeta(absPath),
    ]);
    const mime = FORMAT_MIME[meta.format];
    if (mime === undefined) {
      return null;
    }
    return {
      path: absPath,
      fileName,
      bytes: fileStat.size,
      mime,
      width: meta.width,
      height: meta.height,
      sha256,
    };
  } catch {
    return null;
  }
}

/**
 * 复核索引条目指向的原件：文件存在、是普通文件、大小与 SHA-256 都和条一致。
 * 失败返回可直接上抛的信封；一致返回 null。重复导入不能绕过这一步。
 */
async function verifyIndexedOriginal(
  root: string,
  asset: Asset,
): Promise<ImportResult<never> | null> {
  const absolute = join(root, ...asset.originalPath.split('/'));
  try {
    const info = await stat(absolute);
    if (!info.isFile() || info.size !== asset.bytes) {
      return preconditionFailure('invalid-state', asset.originalPath);
    }
    if ((await sha256File(absolute)) !== asset.sha256) {
      return preconditionFailure('invalid-state', asset.originalPath);
    }
    return null;
  } catch (error) {
    if (isMissingEntry(error)) {
      return preconditionFailure('invalid-state', asset.originalPath);
    }
    return ioFailure(error);
  }
}

/** 按指纹查找已登记且原件盘面完整的素材（供分片上传秒传去重）。 */
export async function findVerifiedIndexedAssetBySha(
  root: string,
  sha256: string,
): Promise<ImportResult<Asset | null>> {
  const assetsFile = assetsIndexFilePath(root);
  const assetsRel = toPosix(relative(root, assetsFile));
  const existing = await readAssetsIndex(assetsFile, assetsRel);
  if (!existing.ok) {
    return existing;
  }
  const matched = existing.value.find((asset) => asset.sha256 === sha256);
  if (matched === undefined) {
    return { ok: true, value: null };
  }
  const verified = await verifyIndexedOriginal(root, matched);
  if (verified !== null) {
    return verified;
  }
  return { ok: true, value: matched };
}

/**
 * 项目的「已知指纹 → Asset id」表，供 scan 标重复。
 *
 * 读不出来（还没导入过 / 被外部改坏）就当空表：scan 是建议性的，apply 在锁内
 * 还会重判重复，这里不因为建议信息的缺失把只读扫描整个挡住。
 */
async function readKnownShaMap(root: string): Promise<ReadonlyMap<string, string>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(assetsIndexFilePath(root), 'utf8'));
    if (!Array.isArray(parsed)) {
      return new Map();
    }
    const map = new Map<string, string>();
    for (const entry of parsed) {
      const result = AssetSchema.safeParse(entry);
      if (result.success) {
        map.set(result.data.sha256, result.data.id);
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

/**
 * apply：一次命令一把锁。锁内失败（schema / env / precondition）与锁本身失败
 * （locked / version）都原样进信封——与 state.ts 的 save 同一条口径。
 *
 * 锁外读一次 `project.json` 只为选锁用途（D-235 / ADR-0084，与 state.ts 的保存门、
 * content.ts 的 `pageWriteOptions` 同款）：严格合法 v2 才给写锁追加 `block-project`
 * 用途（`resolveWritePermission` 的 supported=2 且要求 kind==='v2'），v1 与未来版本
 * 保持默认 `project`。读盘抛错在这里接住并按既有 env 信封返回——坏 project.json 时
 * 锁都不进、零写入，与锁内 `importWriteGate` 的 ioFailure 同形（路由层不兜底，既有
 * 守卫「corrupt → env」断言依赖此形状）。这次锁外读不用于任何业务判定；锁内的
 * `importWriteGate` 基于它自己那次读盘把关（两次读盘之间换盘由它兜住）。
 */
export async function applyImport(
  root: string | null,
  input: {
    readonly directory: string;
    readonly files: readonly string[];
    readonly titleOverrides?: ReadonlyMap<string, string>;
  },
  deps: ImportDeps,
): Promise<ImportResult<ImportApplyValue>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailure(error);
  }
  const outcome = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    {
      waitSeconds: 0,
      ...(document.ok && document.value.kind === 'v2' ? { purpose: 'block-project' as const } : {}),
    },
    () => applyInsideLock(root, input, deps),
  );
  if (!outcome.ok) {
    return failureOf(outcome.failure);
  }
  return outcome.value;
}

async function applyInsideLock(
  root: string,
  input: {
    readonly directory: string;
    readonly files: readonly string[];
    readonly titleOverrides?: ReadonlyMap<string, string>;
  },
  deps: ImportDeps,
): Promise<ImportResult<ImportApplyValue>> {
  const gate = await importWriteGate(root);
  if (gate !== null) {
    return gate;
  }
  const assetsFile = assetsIndexFilePath(root);
  const assetsRel = toPosix(relative(root, assetsFile));
  // 站点 Git 边界与用户改动预检：必须早于原件复制、派生与索引重写。
  // - 站点没有自己的 .git（哪怕上级目录是仓库）→ 拒绝，绝不写父仓；
  // - 真实 index 被他人锁住 → 拒绝，不移动 HEAD、不删锁；
  // - assets.json 自身已暂存/仅工作目录有改动 → 拒绝，不覆盖也不夹带用户改动。
  const gitGate = await preflightImportHistory(root, assetsRel);
  if (gitGate !== null) {
    return gitGate;
  }
  const existing = await readAssetsIndex(assetsFile, assetsRel);
  if (!existing.ok) {
    return existing;
  }
  const assets = existing.value;
  const knownSha = new Set(assets.map((asset) => asset.sha256));
  const indexedBySha = new Map(assets.map((asset) => [asset.sha256, asset]));
  const importedBySha = new Map<string, Asset>();

  const imported: { readonly asset: Asset; readonly sourcePath: string }[] = [];
  const skipped: { path: string; reason: ImportSkipReason }[] = [];
  const originalsDir = originalsDirPath(root);

  for (const file of input.files) {
    const absPath = resolve(input.directory, file);
    const statOutcome = await statOrSkip(absPath, skipped);
    if (!statOutcome.ok) {
      return statOutcome;
    }
    const fileStat = statOutcome.value;
    if (fileStat === null) {
      continue;
    }
    const extension = extensionOf(absPath);
    if (!IMPORTABLE_EXTENSIONS.has(extension)) {
      skipped.push({ path: absPath, reason: 'unsupported' });
      continue;
    }
    let sha256: string;
    try {
      sha256 = await sha256File(absPath);
    } catch {
      skipped.push({ path: absPath, reason: 'unsupported' });
      continue;
    }
    // 重复只认指纹（M02-R05）：本批已导入过、或 assets.json 里已有，都跳过。
    // 但跳过前必须复核索引指向的原件字节：索引存在、原件被外部改坏/删掉时，
    // 不能报 duplicate 成功（那等于让索引继续指向坏文件）。
    if (knownSha.has(sha256)) {
      const existingAsset = indexedBySha.get(sha256) ?? importedBySha.get(sha256);
      if (existingAsset !== undefined) {
        const verified = await verifyIndexedOriginal(root, existingAsset);
        if (verified !== null) {
          return verified;
        }
      }
      skipped.push({ path: absPath, reason: 'duplicate' });
      continue;
    }
    let meta: ImageMeta;
    try {
      meta = await readImageMeta(absPath);
    } catch {
      skipped.push({ path: absPath, reason: 'unsupported' });
      continue;
    }
    const mime = FORMAT_MIME[meta.format];
    if (mime === undefined) {
      skipped.push({ path: absPath, reason: 'unsupported' });
      continue;
    }

    const originalRel = toPosix(relative(root, join(originalsDir, `${sha256}${extension}`)));
    const copyOutcome = await ensureOriginal({
      originalsDir,
      sha256,
      extension,
      sourcePath: absPath,
      relPath: originalRel,
    });
    if (!copyOutcome.ok) {
      return copyOutcome;
    }
    // S5 / D-094（assetFiles 接线）：原图落地后生成派生图，落到 assets/public/<sha>/<w>.webp|avif。
    // 构建侧 `loadAssetFiles` 只扫这个目录，于是 manifest 的 `assets[].files` 才有值；
    // 派生目录可重建（project-layout.md §5），失败按 env 报，已复制的原件留着不脏。
    // 性能批（站长 2026-10-26 拍板，w11 手记 §9）：导入期**只出最小档缩略图**（B-01
    // 口径：用户等的是「条目进列表、缩略图可显示」）；完整派生档由路由层锁外后台
    // 补全（completePublicVariants）——补齐前构建可开站（只带低档），补齐后下次构建
    // 自然齐全，最终档位与 D-094 原语义一致。
    const extractedExif = await extractImageExif(copyOutcome.value.path);
    const ambientColors = await extractAmbientColors(copyOutcome.value.path).catch(() => undefined);
    const asset: Asset = {
      id: deps.newId(),
      sha256,
      bytes: copyOutcome.value.bytes,
      mime,
      width: meta.width,
      height: meta.height,
      originalPath: toPosix(relative(root, copyOutcome.value.path)),
      importedAt: deps.now().toISOString(),
      title: (input.titleOverrides?.get(absPath) ?? titleFromFileName(absPath)).slice(0, 200),
      text: {},
      exif: extractedExif.exif,
      params: [...extractedExif.params],
      ...(ambientColors === undefined ? {} : { ambientColors }),
    };
    let protection: VariantProtectionConfig | undefined;
    try {
      const doc = await readProjectDocument(root);
      if (doc.ok) {
        protection = await resolveProjectAssetProtection(root, doc.value.value, asset, assets, []);
      }
    } catch {
      protection = undefined;
    }
    const variantsOutcome = await writePublicVariants(root, absPath, sha256, meta, protection);
    if (!variantsOutcome.ok) {
      if (copyOutcome.value.created && variantsOutcome.removeOrphanOriginal) {
        await rm(copyOutcome.value.path, { force: true }).catch(() => undefined);
      }
      return variantsOutcome.failure;
    }
    const parsed = AssetSchema.safeParse(asset);
    if (!parsed.success) {
      if (copyOutcome.value.created) {
        await rm(copyOutcome.value.path, { force: true }).catch(() => undefined);
      }
      return schemaFailure(assetsRel, parsed.error);
    }
    assets.push(parsed.data);
    knownSha.add(sha256);
    importedBySha.set(sha256, parsed.data);
    imported.push({ asset: parsed.data, sourcePath: absPath });
  }

  if (imported.length > 0) {
    // 预检后同路径变化（TOCTOU）：复制/派生期间可能有人写入或改动了 assets.json。
    // 写索引之前再跑一次同款预检（Git 边界 + 锁 + 四态），变化即拒绝，不覆盖用户字节。
    const recheck = await preflightImportHistory(root, assetsRel);
    if (recheck !== null) {
      return recheck;
    }
    let previousAssetsText: string | null = null;
    try {
      previousAssetsText = await readFile(assetsFile, 'utf8');
    } catch (error) {
      if (!isMissingEntry(error)) {
        return ioFailure(error);
      }
    }
    try {
      await writeTextAtomic(assetsFile, canonicalJson(assets));
    } catch (error) {
      return ioFailure(error);
    }
    // 自动记录（用户拍板）：只提交本次导入后的 assets 索引，不夹带原图、派生图或
    // 其他工作区改动。HEAD 更新前/后的失败分开处理：
    // - 更新前失败（含 head-moved）：本次未进正式历史，把索引回滚到导入前字节再报 env；
    // - 更新后失败：提交已是 HEAD，**不回滚工作目录**，也**不按成功返回**；若真实
    //   index 尚未确认对齐，recordAssetsHistory 已留下待对齐标记，下一次导入在预检
    //   开头自愈（只对齐该路径），不需要用户手敲 Git。
    const history = await recordAssetsHistory(root, assetsRel, imported.length);
    if (history !== null) {
      if (!history.headUpdated) {
        const rollback = await restoreAssetsIndex(assetsFile, previousAssetsText);
        if (rollback !== null) {
          return rollback;
        }
        return history.failure;
      }
      return history.failure;
    }
  }

  const writtenPaths: string[] = imported.map((entry) => entry.asset.originalPath);
  const results: ImportedAsset[] = imported.map((entry) => ({
    assetId: entry.asset.id,
    sha256: entry.asset.sha256,
    originalPath: entry.asset.originalPath,
    workId: null,
  }));

  if (writtenPaths.length > 0) {
    writtenPaths.push(assetsRel);
    deps.onFilesWritten(writtenPaths);
  }
  return { ok: true, value: { imported: results, skipped } };
}

export interface RescanExifValue {
  readonly scanned: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
  readonly updatedIds: readonly string[];
}

/**
 * 老照片一键补扫相机参数（ADR-0094 / D-285，`POST /api/assets/rescan-exif`）：
 * - 遵循 v2 写门控与产品写锁（`withWriteLock`）；
 * - 仅补扫 `exif === null` 或 `exif.readOk === false` 且原图存在的资产；
 * - 保留已有 `source: 'manual'` 手填参数（同键以手填优先），强制 `location: null`；
 * - 没有任何变化时零写盘、零 Git 提交，不触发 `onFilesWritten`。
 */
export async function rescanAssetsExif(
  root: string | null,
  deps: ImportDeps,
): Promise<ImportResult<RescanExifValue>> {
  if (root === null) {
    return preconditionFailure('not-a-project');
  }
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailure(error);
  }
  const outcome = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    {
      waitSeconds: 0,
      ...(document.ok && document.value.kind === 'v2' ? { purpose: 'block-project' as const } : {}),
    },
    () => rescanExifInsideLock(root, deps),
  );
  if (!outcome.ok) {
    return failureOf(outcome.failure);
  }
  return outcome.value;
}

async function rescanExifInsideLock(
  root: string,
  deps: ImportDeps,
): Promise<ImportResult<RescanExifValue>> {
  const gate = await importWriteGate(root);
  if (gate !== null) {
    return gate;
  }
  const assetsFile = assetsIndexFilePath(root);
  const assetsRel = toPosix(relative(root, assetsFile));
  const existing = await readAssetsIndex(assetsFile, assetsRel);
  if (!existing.ok) {
    return existing;
  }

  let scanned = 0;
  let skipped = 0;
  let failed = 0;
  const updatedIds: string[] = [];
  const nextAssets: Asset[] = [];

  for (const asset of existing.value) {
    if (asset.exif !== null && asset.exif.readOk) {
      skipped += 1;
      nextAssets.push(asset);
      continue;
    }

    scanned += 1;
    const absOriginal = resolve(root, ...asset.originalPath.split('/'));
    const relOriginal = relative(root, absOriginal);
    if (relOriginal === '' || relOriginal.startsWith('..') || isAbsolute(relOriginal)) {
      failed += 1;
      nextAssets.push(asset);
      continue;
    }

    let originalExists: boolean;
    try {
      const info = await stat(absOriginal);
      originalExists = info.isFile();
    } catch {
      originalExists = false;
    }
    if (!originalExists) {
      failed += 1;
      nextAssets.push(asset);
      continue;
    }

    const extracted = await extractImageExif(absOriginal);
    const manualParams = asset.params.filter((item) => item.source === 'manual');
    const manualKeys = new Set(manualParams.map((item) => item.key));
    const newExifParams: ParamItem[] = extracted.params
      .filter((item) => !manualKeys.has(item.key))
      .map((item) => ({ ...item }));
    const nextParams: ParamItem[] = [...newExifParams, ...manualParams];

    const candidate: Asset = {
      ...asset,
      exif: extracted.exif,
      params: nextParams,
    };
    const parsed = AssetSchema.safeParse(candidate);
    if (!parsed.success) {
      return schemaFailure(assetsRel, parsed.error);
    }

    if (canonicalJson(parsed.data) === canonicalJson(asset)) {
      skipped += 1;
      nextAssets.push(asset);
      continue;
    }

    updatedIds.push(parsed.data.id);
    nextAssets.push(parsed.data);
  }

  if (updatedIds.length === 0) {
    return {
      ok: true,
      value: { scanned, updated: 0, skipped, failed, updatedIds: [] },
    };
  }

  const gitGate = await preflightImportHistory(root, assetsRel);
  if (gitGate !== null) {
    return gitGate;
  }

  let previousAssetsText: string | null = null;
  try {
    previousAssetsText = await readFile(assetsFile, 'utf8');
  } catch (error) {
    if (!isMissingEntry(error)) {
      return ioFailure(error);
    }
  }
  try {
    await writeTextAtomic(assetsFile, canonicalJson(nextAssets));
  } catch (error) {
    return ioFailure(error);
  }

  const history = await recordAssetsHistory(root, assetsRel, updatedIds.length, {
    command: 'studio rescan-exif',
    summary: `补扫 ${updatedIds.length} 张照片相机参数`,
    tempDirName: 'studio-rescan-exif',
  });
  if (history !== null) {
    if (!history.headUpdated) {
      const rollback = await restoreAssetsIndex(assetsFile, previousAssetsText);
      if (rollback !== null) {
        return rollback;
      }
      return history.failure;
    }
    return history.failure;
  }

  deps.onFilesWritten([assetsRel]);
  return {
    ok: true,
    value: {
      scanned,
      updated: updatedIds.length,
      skipped,
      failed,
      updatedIds,
    },
  };
}

/**
 * 导入写历史前的只读预检（ADR-0084 第二轮返修，第四轮补安全自愈与改动冲突）。
 *
 * 先自愈上一次「HEAD 已记录、真实 index 未对齐」；只有当前暂存条目仍是本次故障
 * 遗留、且工作目录未被改动时才自动对齐，用户暂存或 HEAD 变化一律保留现场并阻断。
 * 再检查站点自有仓库、HEAD、真实 index 锁与 `content/assets.json` 的四态（不存在 /
 * 未跟踪既有 / 已跟踪干净 / 已跟踪有改动）。预检的 `path-dirty`、`path-conflict`
 * 都是用户自己的改动冲突（precondition，带项目内相对路径），其余是站点 Git
 * 环境不可用（env）。预检失败发生在任何素材写入之前。
 */
async function preflightImportHistory(
  root: string,
  assetsRel: string,
): Promise<StudioFailure | null> {
  const pending = await reconcilePendingHistory(root, { expectedPath: assetsRel });
  if (!pending.ok) {
    if (pending.kind === 'conflict') {
      return preconditionFailure('invalid-state', pending.path ?? assetsRel);
    }
    return ioFailure(
      new Error(`站点 Git 待对齐恢复失败（${pending.reason ?? pending.kind}）：${pending.detail}`),
    );
  }
  try {
    await gitPreflightIsolatedCommit(root, {
      paths: [assetsRel],
      requireCleanPaths: true,
    });
    return null;
  } catch (error) {
    if (error instanceof GitIsolatedCommitError) {
      if (error.reason === 'path-dirty' || error.reason === 'path-conflict') {
        return preconditionFailure('invalid-state', assetsRel);
      }
      return ioFailure(new Error(`站点 Git 不可用（${error.reason}）：${error.detail}`));
    }
    return ioFailure(error);
  }
}

/** 自动记录失败的机器描述：`headUpdated` 决定调用方能否回滚索引。 */
interface AssetsHistoryFailure {
  readonly failure: StudioFailure;
  readonly headUpdated: boolean;
}

/**
 * 自动记录本次导入的正式数据：隔离 index 只提交 `content/assets.json`。
 *
 * 用 `gitCommitPathsIsolated` 而不是普通 `git add` + `git commit`：用户既有暂存不
 * 被夹带，原图（`.gitignore` 默认忽略）与派生图不会进历史。提交信息不含时间戳/
 * 随机串；临时 index 放 `.txn/studio-import/`，结束后清理。
 *
 * 返回 `null` = 已提交且真实 index 已刷新；否则带 `headUpdated` 供调用方区分
 * 回滚边界（HEAD 已移动的提交不得当未提交回滚）。
 */
async function recordAssetsHistory(
  root: string,
  assetsRel: string,
  count: number,
  meta: {
    readonly command: string;
    readonly summary: string;
    readonly tempDirName: string;
  } = {
    command: 'studio import',
    summary: `导入 ${count} 张照片`,
    tempDirName: 'studio-import',
  },
): Promise<AssetsHistoryFailure | null> {
  const tempDir = join(root, '.txn', meta.tempDirName);
  try {
    const message = formatCommitMessage({
      command: meta.command,
      summary: meta.summary,
      details: { assets: count, index: assetsRel },
    });
    await gitCommitPathsIsolated(root, {
      message,
      paths: [assetsRel],
      indexFile: join(tempDir, 'git-index'),
    });
    return null;
  } catch (error) {
    if (error instanceof GitIsolatedCommitError) {
      const failure = ioFailure(new Error(`自动记录失败（${error.reason}）：${error.detail}`));
      // HEAD 已更新、index 未确认对齐：留下标记（含提交前 index 快照），
      // 下一次导入或 CLI 写命令先验证遗留状态再决定是否自愈。
      if (error.headUpdated && error.indexRefreshFailed && error.commitId !== null) {
        const indexBefore = error.indexBefore?.[assetsRel];
        try {
          await writePendingHistory(root, {
            commitId: error.commitId,
            path: assetsRel,
            ...(indexBefore === undefined ? {} : { indexBefore }),
          });
        } catch (markerError) {
          return {
            failure: ioFailure(
              new Error(
                `自动记录失败（${error.reason}）：${error.detail}；待对齐标记写入失败：${String(markerError)}`,
              ),
            ),
            headUpdated: true,
          };
        }
      }
      return { failure, headUpdated: error.headUpdated };
    }
    return { failure: ioFailure(error), headUpdated: false };
  } finally {
    try {
      await rm(tempDir, { recursive: true, force: true });
    } catch {
      // 临时 index 清理失败不改变导入结论；下次导入会覆盖同名临时目录。
    }
  }
}

/** 自动记录失败时把索引恢复到导入前字节（文件原本不存在则删除）。 */
async function restoreAssetsIndex(
  assetsFile: string,
  previousText: string | null,
): Promise<StudioFailure | null> {
  try {
    if (previousText === null) {
      await rm(assetsFile, { force: true });
    } else {
      await writeTextAtomic(assetsFile, previousText);
    }
    return null;
  } catch (error) {
    return ioFailure(error);
  }
}

/**
 * 导入写入口的版本门（W16 S7 P3 G01，ADR-0078 / D-227，data-model.md §11.3-5/6）：
 * v1 项目维持只读——apply 在产品写锁内、基于**这次锁内读盘**的当前 `project.json`
 * 判版本，非 v2 或读不出文档（高于当前版本）一律 `precondition / invalid-state`
 * （path 用 `project.json`——导入没有目标实体相对路径可指，id 尚未生成、目录在
 * 项目外）。判定不用 open 缓存。拒绝先于 assets 索引读取、源文件 stat / 哈希 /
 * 图片解码、复制、目录创建、ID 生成、assets/works/public 写入与 `onFilesWritten`，
 * 因此被拒请求不触发后台补齐（路由层只在成功后调度）与成功通知。读盘抛错走
 * 既有 env 信封。语义与 content.ts 的页面生命周期门、state.ts 的保存门一致但不
 * 共享实现（不跨模块引私有门）。只服务本文件的 applyImport，不约束 scan（只读）
 * 与 completePublicVariants（锁外、可重建派生目录）。D-235 / ADR-0084 起：真实 v2
 * 已由锁外选定的 `block-project` 用途放行；本门保留，拦截「锁外判定之后、锁内执行
 * 之前盘面被换成非 v2 / 坏文件」的窗口——此处拒绝时素材索引尚未读取、任何写入
 * 尚未发生。
 */
async function importWriteGate(root: string): Promise<StudioFailure | null> {
  let document: Awaited<ReturnType<typeof readProjectDocument>>;
  try {
    document = await readProjectDocument(root);
  } catch (error) {
    return ioFailure(error);
  }
  if (!document.ok || document.value.kind !== 'v2') {
    return preconditionFailure('invalid-state', 'project.json');
  }
  return null;
}

/** `content/assets.json` 读入并整份按 AssetSchema 校验：现状坏了就不写（不静默续写坏数据）。
 *
 * 文件**缺失**（ENOENT）按空表处理：`psb init` 不落这个文件（project-layout.md 标
 * optional），空项目首次导入是主路径——此前按 invalid-state 拒掉是缺陷（站长 2026-10-26
 * 拍板修复，与 scan 侧 `readKnownShaMap` 的容忍口径对齐）；读得出但内容坏（语法 /
 * 形状）仍然整批拒绝。 */
async function readAssetsIndex(
  assetsFile: string,
  relPath: string,
): Promise<ImportResult<Asset[]>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(assetsFile, 'utf8'));
  } catch (error) {
    if (isMissingEntry(error)) {
      return { ok: true, value: [] };
    }
    if (error instanceof SyntaxError) {
      return schemaFailure(relPath, { issues: [{ code: 'schema.invalid', path: [] }] });
    }
    return ioFailure(error);
  }
  if (!Array.isArray(parsed)) {
    return schemaFailure(relPath, { issues: [{ code: 'schema.invalid', path: [] }] });
  }
  const assets: Asset[] = [];
  for (const entry of parsed) {
    const result = AssetSchema.safeParse(entry);
    if (!result.success) {
      return schemaFailure(relPath, result.error);
    }
    assets.push(result.data);
  }
  return { ok: true, value: assets };
}

/** stat 失败进 skipped：文件不在（或不是文件）按 `missing`（value: null），其他 I/O 错误按 `env` 挡住整批。 */
async function statOrSkip(
  absPath: string,
  skipped: { path: string; reason: ImportSkipReason }[],
): Promise<ImportResult<{ size: number } | null>> {
  try {
    const fileStat = await stat(absPath);
    if (!fileStat.isFile()) {
      skipped.push({ path: absPath, reason: 'missing' });
      return { ok: true, value: null };
    }
    return { ok: true, value: fileStat };
  } catch (error) {
    if (isMissingEntry(error)) {
      skipped.push({ path: absPath, reason: 'missing' });
      return { ok: true, value: null };
    }
    return ioFailure(error);
  }
}

/**
 * 派生编码的进程内并发闸门（media pool：min(4, 核数-1)）。`renderVariants` 不传池是
 * 逐档串行编码——一张 24MP 全量档（≤4 宽 × webp+avif ≈ 8 次编码）串行 ≈ 3.9s 是
 * B-02 超预算的主因；接池后同张图多档并行（performance.md §3.2「并发度按实现默认值」）。
 */
const DERIVE_POOL = createWorkerPool();

/** 只保留最小宽度档的派生计划（导入期缩略图）：planVariants 恒有至少一档（cap 档）。 */
function thumbnailPlan(plan: VariantPlan): VariantPlan {
  const [smallest] = plan.widths;
  return smallest === undefined ? plan : { ...plan, widths: [smallest] };
}

/** 派生图写入（导入期）：只出最小档缩略图，`assets/public/<sha>/<w>.webp|avif`。 */
async function writePublicVariants(
  root: string,
  absPath: string,
  sha256: string,
  meta: ImageMeta,
  protection?: VariantProtectionConfig,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: StudioFailure; readonly removeOrphanOriginal: boolean }
> {
  try {
    await renderVariants(
      {
        absPath,
        sha256,
        outDir: join(publicDirPath(root), sha256),
        naming: 'public',
        ...(protection === undefined ? {} : { protection }),
      },
      thumbnailPlan(planVariants(meta)),
      DERIVE_POOL,
    );
    return { ok: true };
  } catch (error) {
    const removeOrphanOriginal =
      error instanceof MediaError &&
      (error.code === 'MEDIA_DECODE_FAILED' || error.code === 'MEDIA_UNSUPPORTED_FORMAT');
    return { ok: false, failure: ioFailure(error), removeOrphanOriginal };
  }
}

/** 后台补全的结局：completed = 成功补齐的素材数；failed 只计数不打断（可重跑自愈）。 */
export interface VariantCompletionSummary {
  readonly completed: number;
  readonly failed: number;
}

/**
 * 后台补全：为已导入素材补齐导入期未生成的完整派生档。已存在的档走缓存复用
 * （renderVariants 的 fresh 检查），只编码缺档；逐张串行、张内多档走池。
 *
 * 在**锁外**跑：派生目录可重建（project-layout.md §5）、media 写文件是临时名 +
 * rename，不碰任何内容文件，所以不需要 `.lock`；与下一次 applyImport 并发写同一
 * sha 目录时两端都是「算出同内容再原子换名」，最坏重复编码一次，无撕裂。
 * 失败按张计数、不抛——派生目录可重建，下次导入或重跑本函数即自愈（登记：暂无
 * 独立重试触发点，补齐前的低档中间态可正常开站）。
 */
export async function completePublicVariants(
  root: string,
  imported: readonly ImportedAsset[],
  pool: MediaWorkerPool = DERIVE_POOL,
): Promise<VariantCompletionSummary> {
  let completed = 0;
  let failed = 0;
  const doc = await readProjectDocument(root).catch(() => null);
  const content =
    doc !== null && doc.ok
      ? await loadContentTolerant(root, { skipPages: true }).catch(() => null)
      : null;

  const originalsDir = resolve(root, 'assets', 'originals');
  const realOriginalsDir = await realpath(originalsDir).catch(() => null);

  for (const entry of imported) {
    try {
      const relPath = entry.originalPath;
      if (
        relPath.length === 0 ||
        relPath.includes('\0') ||
        relPath.includes('\\') ||
        relPath.startsWith('/') ||
        isAbsolute(relPath)
      ) {
        failed += 1;
        continue;
      }
      const segments = relPath.split('/');
      if (
        segments.some((seg) => seg === '' || seg === '.' || seg === '..') ||
        segments[0] !== 'assets' ||
        segments[1] !== 'originals' ||
        segments.length < 3
      ) {
        failed += 1;
        continue;
      }
      const absPath = resolve(root, ...segments);
      const relToOriginals = relative(originalsDir, absPath);
      if (
        relToOriginals.length === 0 ||
        relToOriginals.startsWith('..') ||
        isAbsolute(relToOriginals)
      ) {
        failed += 1;
        continue;
      }
      if (realOriginalsDir === null) {
        failed += 1;
        continue;
      }
      const realAssetPath = await realpath(absPath);
      const realRel = relative(realOriginalsDir, realAssetPath);
      if (realRel.length === 0 || realRel.startsWith('..') || isAbsolute(realRel)) {
        failed += 1;
        continue;
      }
      const meta = await readImageMeta(realAssetPath);
      let protection: VariantProtectionConfig | undefined;
      let rotation: Asset['rotation'];
      if (doc !== null && doc.ok && content !== null) {
        const assetRecord = content.value.assets.find((item) => item.id === entry.assetId);
        if (assetRecord !== undefined) {
          rotation = assetRecord.rotation;
          protection = await resolveProjectAssetProtection(
            root,
            doc.value.value,
            assetRecord,
            content.value.assets,
            content.value.works,
          );
        }
      }
      const effective = effectiveAssetDimensions({
        width: meta.width,
        height: meta.height,
        rotation,
      });
      await renderVariants(
        {
          absPath,
          sha256: entry.sha256,
          outDir: join(publicDirPath(root), entry.sha256),
          naming: 'public',
          ...(protection === undefined ? {} : { protection }),
          ...(rotation === undefined || rotation === 0 ? {} : { rotation }),
        },
        planVariants({ ...meta, width: effective.width, height: effective.height }),
        pool,
      );
      completed += 1;
    } catch {
      failed += 1;
    }
  }
  return { completed, failed };
}

/** 路由层的触发口：导入成功后 fire-and-forget 补全，错误不进信封、不打断服务。 */
export function scheduleVariantCompletion(root: string, imported: readonly ImportedAsset[]): void {
  if (imported.length === 0) {
    return;
  }
  void completePublicVariants(root, imported).catch(() => undefined);
}

export function titleFromFileName(absPath: string): string {
  const base = absPath.split(/[\\/]/).pop() ?? absPath;
  const withoutExtension = base.replace(/\.[^.]+$/, '');
  // schema 的 200 字符上限在这里兜住；显示字符 ≤20 是检查器（I-03）的事，不在 schema。
  return withoutExtension.slice(0, 200);
}

function extensionOf(name: string): string {
  return extname(name).toLowerCase();
}

function isMissingEntry(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function isWrongType(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOTDIR' || code === 'EINVAL';
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}
