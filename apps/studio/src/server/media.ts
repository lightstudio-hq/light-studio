/**
 * 只读取图通道（studio-http.md §3 / §5，ADR-0047 的 B1 前置 P2）。
 *
 * 两条路由同一原则：**只认 id / sha，不接受路径**。
 * - `/api/asset/:id/image`：id → `content/assets.json` 的 sha256 → 项目派生目录
 *   `assets/public/<sha>/<w>.webp`；缺档取不大于请求宽度的最大档，再缺回原件。
 *   派生目录可重建，读不到只回退，不在这里补渲染（渲染归导入与构建）。
 * - `/api/import/thumb/:sha`：sha 必须出现在**本次扫描会话**里；用 `renderVariants`
 *   以单档 128px/WebP 渲染到系统临时目录，读入内存后删目录，内存 LRU 上限 256。
 *
 * 鉴权与来路门在路由分发之前（auth.ts），本文件不重复判定。
 */

import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

import { AssetSchema, effectiveAssetDimensions, type Asset } from '@psb/core-schema';
import {
  VARIANT_ENCODER_VERSION,
  readImageMeta,
  renderVariants,
  sha256Hex,
  type VariantPlan,
} from '@psb/media';
import { assetsIndexFilePath, publicDirPath } from '@psb/project-io';

import { failureOf, ioFailure } from './state.js';
import type { StudioFailure } from './types.js';

/** 契约白名单（studio-http.md §3）：默认 480，其它值按 usage 拒收。 */
export const IMAGE_WIDTHS = [480, 960, 1440, 2160] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

export function isImageWidth(value: number): value is ImageWidth {
  return (IMAGE_WIDTHS as readonly number[]).includes(value);
}

/** 未启用保护的常规派生图与原件：路径内容寻址不可变（studio-http.md §3）。 */
const IMAGE_CACHE_CONTROL = 'private, max-age=86400, immutable';

/** 已启用水印 / EXIF 底框保护的派生图：使用内容哈希 ETag + no-cache 确保重绘后立即可见新像素。 */
const PROTECTED_IMAGE_CACHE_CONTROL = 'private, no-cache';

/** 导入缩略图属于一次扫描会话，不跨会话缓存。 */
const THUMB_CACHE_CONTROL = 'no-store';

const THUMB_WIDTH = 128;
const THUMB_LRU_CAPACITY = 256;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

export interface BinaryPayload {
  readonly bytes: Buffer;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly etag?: string;
}

export type MediaResult<T> = { readonly ok: true; readonly value: T } | StudioFailure;

/** 扫描会话里一条候选的最小信息：缩略图渲染要原图路径与尺寸。 */
export interface ScanSessionEntry {
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

/**
 * 扫描会话 + 缩略图 LRU。
 *
 * 会话只保留**最近一次成功扫描**的 sha 表（重新扫描即替换）；LRU 是内容寻址的，
 * 但命中前仍先查会话——旧扫描的缓存不能绕过「本次扫描没出现过」这条门。
 */
export class MediaSession {
  private scan = new Map<string, ScanSessionEntry>();
  private readonly thumbs = new Map<string, Buffer>();

  constructor(private readonly thumbCapacity = THUMB_LRU_CAPACITY) {}

  replaceScan(entries: Iterable<readonly [string, ScanSessionEntry]>): void {
    this.scan = new Map(entries);
  }

  mergeScan(entries: Iterable<readonly [string, ScanSessionEntry]>): void {
    for (const [sha, entry] of entries) {
      this.scan.set(sha, entry);
    }
  }

  scanEntry(sha: string): ScanSessionEntry | undefined {
    return this.scan.get(sha);
  }

  getThumb(sha: string): Buffer | undefined {
    const cached = this.thumbs.get(sha);
    if (cached !== undefined) {
      // Map 的插入顺序即 LRU 顺序：命中后移到末尾。
      this.thumbs.delete(sha);
      this.thumbs.set(sha, cached);
    }
    return cached;
  }

  setThumb(sha: string, bytes: Buffer): void {
    this.thumbs.delete(sha);
    this.thumbs.set(sha, bytes);
    while (this.thumbs.size > this.thumbCapacity) {
      const oldest = this.thumbs.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.thumbs.delete(oldest);
    }
  }

  /** 只给测试断言容量用。 */
  get thumbCount(): number {
    return this.thumbs.size;
  }
}

/** `GET /api/asset/:id/image?width=`。 */
export async function readAssetImage(
  root: string,
  rawId: string,
  width: ImageWidth,
): Promise<MediaResult<BinaryPayload>> {
  const asset = await findAsset(root, rawId);
  if (asset === null) {
    return notFound('content/assets.json');
  }

  const rotation = asset.rotation ?? 0;
  const variant = await findVariant(root, asset.sha256, width);
  // 若存在旋转（rotation !== 0），派生目录必须含 .psb-digest 才代表已完成旋正重绘；
  // 防止外部直接改写 assets.json 的 rotation 但尚未重绘时误吐出未旋转旧档位。
  if (variant !== null && (rotation === 0 || variant.hasProtection)) {
    if (variant.hasProtection || rotation !== 0) {
      const contentTag = sha256Hex(variant.bytes).slice(0, 12);
      return {
        ok: true,
        value: {
          bytes: variant.bytes,
          contentType: 'image/webp',
          cacheControl: PROTECTED_IMAGE_CACHE_CONTROL,
          etag: `"${asset.sha256}-${String(variant.width)}-${contentTag}"`,
        },
      };
    }
    return {
      ok: true,
      value: {
        bytes: variant.bytes,
        contentType: 'image/webp',
        cacheControl: IMAGE_CACHE_CONTROL,
        etag: `"${asset.sha256}-${String(variant.width)}"`,
      },
    };
  }

  if (rotation !== 0 || isNonBrowserRenderableMime(asset.mime)) {
    const renderedFallback = await renderAssetWebpFallback(root, asset, width);
    if (renderedFallback !== null) {
      return renderedFallback;
    }
    if (rotation !== 0) {
      // rotation 非 0 时严禁将未旋转的 assets/originals 原片字节直接原样吐给前端！
      return ioFailure(new Error(`无法实时渲染旋正预览图：${asset.originalPath}`));
    }
  }

  const original = await readOriginal(root, asset);
  if (!original.ok) {
    return original;
  }
  return {
    ok: true,
    value: {
      bytes: original.value,
      contentType: asset.mime,
      cacheControl: IMAGE_CACHE_CONTROL,
      etag: `"${asset.sha256}-original"`,
    },
  };
}

/** `GET /api/import/thumb/:sha`。 */
export async function readImportThumb(
  session: MediaSession,
  rawSha: string,
): Promise<MediaResult<BinaryPayload>> {
  if (!SHA256_PATTERN.test(rawSha)) {
    return notFound();
  }
  const entry = session.scanEntry(rawSha);
  if (entry === undefined) {
    return notFound();
  }

  const cached = session.getThumb(rawSha);
  if (cached !== undefined) {
    return {
      ok: true,
      value: { bytes: cached, contentType: 'image/webp', cacheControl: THUMB_CACHE_CONTROL },
    };
  }

  const rendered = await renderImportThumb(entry, rawSha);
  if (!rendered.ok) {
    return rendered;
  }
  session.setThumb(rawSha, rendered.value);
  return {
    ok: true,
    value: {
      bytes: rendered.value,
      contentType: 'image/webp',
      cacheControl: THUMB_CACHE_CONTROL,
    },
  };
}

/** `assets.json` 里按 id 找一条；单条坏数据跳过，整份读不出按 not-found（读路由不修数据）。 */
async function findAsset(root: string, rawId: string): Promise<Asset | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(assetsIndexFilePath(root), 'utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  for (const entry of parsed) {
    const result = AssetSchema.safeParse(entry);
    if (result.success && result.data.id === rawId) {
      return result.data;
    }
  }
  return null;
}

/**
 * 在 `assets/public/<sha>/` 里挑不大于请求宽度的最大 WebP 档。
 * 目录不存在、没有可用档位、单档读失败都返回 null，由调用方回退原件。
 */
async function findVariant(
  root: string,
  sha256: string,
  requested: ImageWidth,
): Promise<{
  readonly bytes: Buffer;
  readonly width: number;
  readonly hasProtection: boolean;
} | null> {
  const dir = join(publicDirPath(root), sha256);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const hasProtection = names.includes('.psb-digest');
  const widths = [
    ...new Set(
      names
        .map((name) => /^(\d+)\.webp$/u.exec(name)?.[1])
        .filter((raw): raw is string => raw !== undefined)
        .map((raw) => Number(raw))
        .filter((width) => Number.isInteger(width) && width > 0 && width <= requested),
    ),
  ].sort((left, right) => right - left);

  for (const width of widths) {
    try {
      return {
        bytes: await readFile(join(dir, `${String(width)}.webp`)),
        width,
        hasProtection,
      };
    } catch {
      // 这一档读不出来就试下一档；全部失败回原件。
    }
  }
  return null;
}

async function readOriginal(root: string, asset: Asset): Promise<MediaResult<Buffer>> {
  const target = resolveOriginalPath(root, asset);
  if (target === null) {
    return notFound('content/assets.json');
  }
  try {
    return { ok: true, value: await readFile(target) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return notFound(asset.originalPath);
    }
    return ioFailure(error);
  }
}

function resolveOriginalPath(root: string, asset: Asset): string | null {
  const base = resolve(root);
  const target = resolve(base, asset.originalPath);
  if (target !== base && !target.startsWith(base + sep)) {
    return null;
  }
  return target;
}

function isNonBrowserRenderableMime(mime: string): boolean {
  return mime === 'image/heic' || mime === 'image/tiff' || mime.startsWith('image/x-');
}

/**
 * 浏览器不可直渲格式（HEIC / TIFF / 相机 RAW）在缺少派生图时按需临时生成单档 WebP 回退。
 * 原件不存在先返回 `not-found`；编码/解码失败时返回 `null` 由外层回退 `readOriginal`。
 */
async function renderAssetWebpFallback(
  root: string,
  asset: Asset,
  width: ImageWidth,
): Promise<MediaResult<BinaryPayload> | null> {
  const target = resolveOriginalPath(root, asset);
  if (target === null) {
    return notFound('content/assets.json');
  }
  try {
    const info = await stat(target);
    if (!info.isFile()) {
      return notFound(asset.originalPath);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return notFound(asset.originalPath);
    }
    return ioFailure(error);
  }

  let dir: string | null = null;
  try {
    const rotation = asset.rotation ?? 0;
    const meta = await readImageMeta(target);
    const effective = effectiveAssetDimensions({
      width: meta.width,
      height: meta.height,
      rotation,
    });
    const renderWidth = Math.max(1, Math.min(width, Math.floor(effective.width)));
    const plan: VariantPlan = {
      sourceWidth: effective.width,
      sourceHeight: effective.height,
      widths: [renderWidth],
      formats: ['webp'],
      maxWidth: renderWidth,
      encoderVersion: VARIANT_ENCODER_VERSION,
    };
    dir = await mkdtemp(join(tmpdir(), 'psb-asset-fallback-'));
    const rendered = await renderVariants(
      {
        absPath: target,
        sha256: asset.sha256,
        outDir: dir,
        naming: 'public',
        ...(rotation === 0 ? {} : { rotation }),
      },
      plan,
    );
    const variant = rendered.variants[0];
    if (variant === undefined) {
      return null;
    }
    const bytes = await readFile(variant.path);
    if (rotation !== 0) {
      const contentTag = sha256Hex(bytes).slice(0, 12);
      return {
        ok: true,
        value: {
          bytes,
          contentType: 'image/webp',
          cacheControl: PROTECTED_IMAGE_CACHE_CONTROL,
          etag: `"${asset.sha256}-${String(width)}-${contentTag}"`,
        },
      };
    }
    return {
      ok: true,
      value: {
        bytes,
        contentType: 'image/webp',
        cacheControl: IMAGE_CACHE_CONTROL,
        etag: `"${asset.sha256}-${String(width)}-fallback"`,
      },
    };
  } catch {
    return null;
  } finally {
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/**
 * 单档 128px/WebP 缩略图：临时目录 → renderVariants → 读入内存 → 删目录。
 * 源图比 128 窄时不放大（withoutEnlargement 在 media 里），宽度取源宽。
 */
async function renderImportThumb(
  entry: ScanSessionEntry,
  sha256: string,
): Promise<MediaResult<Buffer>> {
  const width = Math.max(1, Math.min(THUMB_WIDTH, Math.floor(entry.width)));
  const plan: VariantPlan = {
    sourceWidth: entry.width,
    sourceHeight: entry.height,
    widths: [width],
    formats: ['webp'],
    maxWidth: THUMB_WIDTH,
    encoderVersion: VARIANT_ENCODER_VERSION,
  };

  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), 'psb-thumb-'));
    const rendered = await renderVariants(
      { absPath: entry.path, sha256, outDir: dir, naming: 'public' },
      plan,
    );
    const variant = rendered.variants[0];
    if (variant === undefined) {
      return failureOf({ errorKind: 'internal', params: { stage: 'import-thumb' } });
    }
    return { ok: true, value: await readFile(variant.path) };
  } catch (error) {
    return ioFailure(error);
  } finally {
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

function notFound(path?: string): StudioFailure {
  return failureOf({
    errorKind: 'precondition',
    precondition: path === undefined ? { reason: 'not-found' } : { reason: 'not-found', path },
  });
}
