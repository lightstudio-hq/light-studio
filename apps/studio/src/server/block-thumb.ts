/**
 * 板块双底色缩略图只读服务（`GET /api/blocks/thumb/:familyId/:blockId/:version`；ADR-0099 / D-300）。
 *
 * - 纯只读、零写盘、不取项目 `.lock`；`origin=official` 时无需打开用户项目即可服务。
 * - 严格按 `BlockSlugSchema` / `ExactVersionSchema` 与 `realpath` 边界守卫防止任何路径逃逸。
 * - 优先读取清单 `preview.thumbnailDark` / `preview.thumbnailLight`，缺省依次回退 `preview.thumbnail`
 *   与同目录 `thumb-dark.webp` / `thumb-light.webp`。
 */
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { BlockSlugSchema, ExactVersionSchema } from '@psb/core-schema';
import { sha256Hex } from '@psb/media';
import { createProjectBlocksReader } from '@psb/project-io';
import {
  collectOfficialBlockIds,
  createNodeResourceSource,
  isWithinRoot,
  loadBlock,
  loadProjectBlock,
  loadStyleFamily,
  validateRelativePath,
} from '@psb/skill-cli';

import type { BinaryResponse } from './http.js';
import type { StudioFailure } from './types.js';

export type BlockThumbOrigin = 'official' | 'project';
export type BlockThumbTone = 'dark' | 'light';

export interface ReadBlockThumbOptions {
  readonly familyId: string;
  readonly blockId: string;
  readonly version: string;
  readonly variant?: string | null | undefined;
  readonly tone?: string | null | undefined;
  readonly origin?: string | null | undefined;
  readonly productionStyleFamilyRoots: readonly string[];
  readonly projectRoot: string | null;
}

export type BlockThumbResult =
  | { readonly ok: true; readonly value: BinaryResponse }
  | { readonly ok: false; readonly status: 400 | 404; readonly failure: StudioFailure };

const CACHE_CONTROL = 'private, max-age=86400';

function notFoundThumb(path: string): BlockThumbResult {
  return {
    ok: false,
    status: 404,
    failure: {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'not-found', path },
    },
  };
}

function badQuery(arg: string, expected: string, received: string): BlockThumbResult {
  return {
    ok: false,
    status: 400,
    failure: {
      ok: false,
      errorKind: 'usage',
      usage: { arg, expected, received },
    },
  };
}

function parseTone(raw: string | null | undefined): BlockThumbTone | null {
  if (raw === undefined || raw === null || raw === '') return 'dark';
  if (raw === 'dark' || raw === 'light') return raw;
  return null;
}

function parseOrigin(raw: string | null | undefined): BlockThumbOrigin | null {
  if (raw === undefined || raw === null || raw === '') return 'official';
  if (raw === 'official' || raw === 'project') return raw;
  return null;
}

export interface ThumbPreviewFields {
  readonly thumbnail?: string | undefined;
  readonly thumbnailDark?: string | undefined;
  readonly thumbnailLight?: string | undefined;
}

export interface WebpDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ReadBlockThumbDimensionsOptions {
  readonly boundaryRoot: string;
  readonly resolvedBoundaryRoot?: string | undefined;
  readonly versionDir: string;
  readonly variantPreview?: ThumbPreviewFields | undefined;
  readonly manifestPreview?: ThumbPreviewFields | undefined;
  readonly variantId?: string | undefined;
  readonly tone: BlockThumbTone;
}

const WEBP_HEADER_BYTES = 30;
const MAX_DIMENSION_CACHE_ENTRIES = 4096;
const thumbDimensionCache = new Map<
  string,
  { readonly mtimeMs: number; readonly size: number; readonly dims: WebpDimensions | null }
>();

/**
 * 解析 WebP 二进制头前 30 字节中的画面宽高（支持 VP8 / VP8L / VP8X）。
 */
export function parseWebpDimensions(buf: Uint8Array): WebpDimensions | null {
  if (buf.byteLength < 25) {
    return null;
  }
  // 'RIFF' (0..3) + 'WEBP' (8..11)
  if (
    buf[0] !== 0x52 ||
    buf[1] !== 0x49 ||
    buf[2] !== 0x46 ||
    buf[3] !== 0x46 ||
    buf[8] !== 0x57 ||
    buf[9] !== 0x45 ||
    buf[10] !== 0x42 ||
    buf[11] !== 0x50
  ) {
    return null;
  }
  const c0 = buf[12];
  const c1 = buf[13];
  const c2 = buf[14];
  const c3 = buf[15];
  // 'VP8 '
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x20) {
    if (buf.byteLength < 30) {
      return null;
    }
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
      return null;
    }
    const width = (buf[26]! | (buf[27]! << 8)) & 0x3fff;
    const height = (buf[28]! | (buf[29]! << 8)) & 0x3fff;
    if (width <= 0 || height <= 0) {
      return null;
    }
    return { width, height };
  }
  // 'VP8L'
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x4c) {
    if (buf[20] !== 0x2f) {
      return null;
    }
    const bits = (buf[21]! | (buf[22]! << 8) | (buf[23]! << 16) | (buf[24]! << 24)) >>> 0;
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }
  // 'VP8X'
  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58) {
    if (buf.byteLength < 30) {
      return null;
    }
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
    if (width <= 0 || height <= 0) {
      return null;
    }
    return { width, height };
  }
  return null;
}

/** 缺省变体时从 block.json 解析首变体 id，避免多变体板块触发 variant-ambiguous。 */
export async function resolveManifestVariantId(
  readManifest: () => Promise<Uint8Array | null>,
  explicitVariantId: string | undefined,
): Promise<{ readonly ok: true; readonly variantId: string | undefined } | { readonly ok: false }> {
  if (explicitVariantId !== undefined) {
    return { ok: true, variantId: explicitVariantId };
  }
  const rawBytes = await readManifest();
  if (rawBytes === null) {
    return { ok: true, variantId: undefined };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(rawBytes).replace(/^\uFEFF/u, '')) as {
      variants?: Array<{ id?: unknown }>;
    };
    const firstId = parsed.variants?.[0]?.id;
    return { ok: true, variantId: typeof firstId === 'string' ? firstId : undefined };
  } catch {
    return { ok: false };
  }
}

function candidateThumbPaths(
  variantPreview: ThumbPreviewFields | undefined,
  manifestPreview: ThumbPreviewFields | undefined,
  tone: BlockThumbTone,
  variantId?: string,
): readonly string[] {
  const ordered: string[] = [];
  const push = (value: string | undefined): void => {
    if (value !== undefined && value.trim() !== '' && !ordered.includes(value)) {
      ordered.push(value);
    }
  };
  const variantDefaultPath =
    variantId !== undefined && variantId !== 'default'
      ? `variants/${variantId}/thumb-${tone}.webp`
      : undefined;
  if (tone === 'light') {
    push(variantPreview?.thumbnailLight);
    push(variantPreview?.thumbnail);
    push(variantDefaultPath);
    push(manifestPreview?.thumbnailLight);
    push(manifestPreview?.thumbnail);
    push('thumb-light.webp');
  } else {
    push(variantPreview?.thumbnailDark);
    push(variantPreview?.thumbnail);
    push(variantDefaultPath);
    push(manifestPreview?.thumbnailDark);
    push(manifestPreview?.thumbnail);
    push('thumb-dark.webp');
  }
  return ordered;
}

async function resolveSafeWebpFile(
  boundaryRoot: string,
  versionDir: string,
  candidates: readonly string[],
  preResolvedBoundaryRoot?: string,
): Promise<{ readonly path: string; readonly mtimeMs: number; readonly size: number } | null> {
  let resolvedBoundary: string;
  let resolvedVersionDir: string;
  try {
    resolvedBoundary = preResolvedBoundaryRoot ?? (await realpath(boundaryRoot));
    resolvedVersionDir = await realpath(versionDir);
  } catch {
    return null;
  }
  if (!isWithinRoot(resolvedBoundary, resolvedVersionDir)) {
    return null;
  }

  for (const relativeFile of candidates) {
    if (validateRelativePath(relativeFile) !== null) {
      continue;
    }
    if (extname(relativeFile).toLowerCase() !== '.webp') {
      continue;
    }
    const targetPath = join(resolvedVersionDir, relativeFile);
    let resolvedFile: string;
    try {
      resolvedFile = await realpath(targetPath);
    } catch {
      continue;
    }
    if (
      !isWithinRoot(resolvedVersionDir, resolvedFile) ||
      !isWithinRoot(resolvedBoundary, resolvedFile)
    ) {
      continue;
    }
    try {
      const info = await stat(resolvedFile);
      if (!info.isFile()) {
        continue;
      }
      return { path: resolvedFile, mtimeMs: info.mtimeMs, size: info.size };
    } catch {
      continue;
    }
  }
  return null;
}

async function readSafeWebp(
  boundaryRoot: string,
  versionDir: string,
  candidates: readonly string[],
): Promise<Buffer | null> {
  const resolved = await resolveSafeWebpFile(boundaryRoot, versionDir, candidates);
  if (resolved === null) {
    return null;
  }
  try {
    return Buffer.from(await readFile(resolved.path));
  } catch {
    return null;
  }
}

/**
 * 仅读取安全边界内 WebP 缩略图前 30 字节并解析尺寸（按 `(mtimeMs, size)` 内存缓存）。
 */
export async function readBlockThumbDimensions(
  options: ReadBlockThumbDimensionsOptions,
): Promise<WebpDimensions | null> {
  const candidates = candidateThumbPaths(
    options.variantPreview,
    options.manifestPreview,
    options.tone,
    options.variantId,
  );
  const resolved = await resolveSafeWebpFile(
    options.boundaryRoot,
    options.versionDir,
    candidates,
    options.resolvedBoundaryRoot,
  );
  if (resolved === null) {
    return null;
  }
  const cached = thumbDimensionCache.get(resolved.path);
  if (
    cached !== undefined &&
    cached.mtimeMs === resolved.mtimeMs &&
    cached.size === resolved.size
  ) {
    return cached.dims;
  }
  let dims: WebpDimensions | null;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(resolved.path, 'r');
    const buf = Buffer.alloc(WEBP_HEADER_BYTES);
    const { bytesRead } = await handle.read(buf, 0, WEBP_HEADER_BYTES, 0);
    dims = parseWebpDimensions(buf.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
  if (thumbDimensionCache.size >= MAX_DIMENSION_CACHE_ENTRIES) {
    const oldest = thumbDimensionCache.keys().next().value;
    if (oldest !== undefined) {
      thumbDimensionCache.delete(oldest);
    }
  }
  thumbDimensionCache.set(resolved.path, {
    mtimeMs: resolved.mtimeMs,
    size: resolved.size,
    dims,
  });
  return dims;
}

export async function readBlockThumb(options: ReadBlockThumbOptions): Promise<BlockThumbResult> {
  const tone = parseTone(options.tone);
  if (tone === null) {
    return badQuery('tone', 'dark | light', String(options.tone));
  }
  const origin = parseOrigin(options.origin);
  if (origin === null) {
    return badQuery('origin', 'official | project', String(options.origin));
  }

  if (
    !BlockSlugSchema.safeParse(options.familyId).success ||
    !BlockSlugSchema.safeParse(options.blockId).success ||
    !ExactVersionSchema.safeParse(options.version).success
  ) {
    return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
  }

  let variantId: string | undefined;
  if (options.variant !== undefined && options.variant !== null && options.variant !== '') {
    if (!BlockSlugSchema.safeParse(options.variant).success) {
      return badQuery('variant', 'BlockSlug', options.variant);
    }
    variantId = options.variant;
  }

  if (origin === 'project') {
    if (options.projectRoot === null) {
      return notFoundThumb(`blocks/${options.blockId}/${options.version}`);
    }
    const officialBlockIds = await collectOfficialBlockIds(options.productionStyleFamilyRoots);
    const reader = createProjectBlocksReader(options.projectRoot);
    const resolvedVariant = await resolveManifestVariantId(
      () => reader.readFile(`${options.blockId}/${options.version}/block.json`),
      variantId,
    );
    if (!resolvedVariant.ok) {
      return notFoundThumb(`blocks/${options.blockId}/${options.version}`);
    }
    const loaded = await loadProjectBlock(
      reader,
      {
        blockId: options.blockId,
        version: options.version,
        ...(resolvedVariant.variantId === undefined
          ? {}
          : { variantId: resolvedVariant.variantId }),
      },
      { officialBlockIds },
    );
    if (!loaded.ok) {
      return notFoundThumb(`blocks/${options.blockId}/${options.version}`);
    }
    const manifestPreview = loaded.value.bundle.manifest.preview;
    const variantPreview = loaded.value.bundle.variant.preview;
    const blocksBoundary = join(options.projectRoot, 'blocks');
    const versionDir = join(blocksBoundary, options.blockId, options.version);
    const bytes = await readSafeWebp(
      blocksBoundary,
      versionDir,
      candidateThumbPaths(variantPreview, manifestPreview, tone, resolvedVariant.variantId),
    );
    if (bytes === null) {
      return notFoundThumb(`blocks/${options.blockId}/${options.version}`);
    }
    return {
      ok: true,
      value: {
        bytes,
        contentType: 'image/webp',
        cacheControl: CACHE_CONTROL,
        etag: `"${sha256Hex(bytes)}"`,
      },
    };
  }

  for (const familyRoot of options.productionStyleFamilyRoots) {
    const source = createNodeResourceSource(familyRoot);
    const family = await loadStyleFamily(source);
    if (!family.ok || family.value.provenance.status !== 'approved') {
      continue;
    }
    if (family.value.id !== options.familyId) {
      continue;
    }
    const entry = family.value.blocks.find(
      (candidate) => candidate.id === options.blockId && candidate.version === options.version,
    );
    if (entry === undefined) {
      return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
    }
    const resolvedVariant = await resolveManifestVariantId(
      () => source.readFile(`blocks/${options.blockId}/${options.version}/block.json`),
      variantId,
    );
    if (!resolvedVariant.ok) {
      return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
    }
    const loaded = await loadBlock(source, {
      blockId: options.blockId,
      version: options.version,
      ...(resolvedVariant.variantId === undefined ? {} : { variantId: resolvedVariant.variantId }),
    });
    if (!loaded.ok) {
      return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
    }
    const manifestPreview = loaded.value.manifest.preview;
    const variantPreview = loaded.value.variant.preview;
    const versionDir = join(familyRoot, 'blocks', options.blockId, options.version);
    const bytes = await readSafeWebp(
      familyRoot,
      versionDir,
      candidateThumbPaths(variantPreview, manifestPreview, tone, resolvedVariant.variantId),
    );
    if (bytes === null) {
      return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
    }
    return {
      ok: true,
      value: {
        bytes,
        contentType: 'image/webp',
        cacheControl: CACHE_CONTROL,
        etag: `"${sha256Hex(bytes)}"`,
      },
    };
  }

  return notFoundThumb(`${options.familyId}/${options.blockId}/${options.version}`);
}
