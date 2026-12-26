/**
 * `loadBlock(resourceSource, ref)`：资源契约 v3 的板块加载器（template-contract.md §16.2）。
 *
 * 校验顺序固定（确定性短路）：族清单 → 准入登记 → 清单读取 → 版本 → schema →
 * 引用一致（id/目录、version、族、族版本）→ 摘要 → 结构 → 变体 → 文件字节/路径/realpath →
 * 字体闭包。族级失败整体短路；块级失败只携带本块的诊断。
 *
 * 冲突会话加固（2026-11-03 并入）：来源实现抛出的意外错误统一收敛为
 * `block.resource_invalid` / `io`，不再向外传播异常（registry 据此实现单块隔离）。
 */
import type { Diagnostic } from '@psb/core-schema';

import {
  BlockManifestSchema,
  collectPreviewPaths,
  validateBlockManifestStructure,
  validateParamsValue,
  type BlockManifest,
  type BlockPreview,
  type ParamsNode,
} from './block-manifest.js';
import { diagnostic } from './diagnostics.js';
import {
  BLOCK_MANIFEST_FILE,
  BLOCK_RESOURCE_MANIFEST_VERSION,
  BLOCK_RESOURCE_RENDER_CONTRACT_VERSION,
  SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS,
  computeFileSha256,
  computeManifestDigest,
  loadStyleFamily,
  type FamilyManifest,
} from './family.js';
import { isWithinRoot, validateRelativePath, type ResourceSource } from './source.js';
import type { Result } from './types.js';

/** 加载引用：块 id + 精确版本；变体缺省时要求块恰好声明一个变体。 */
export interface BlockRef {
  readonly blockId: string;
  readonly version: string;
  readonly variantId?: string;
}

/** 加载成功后一次性读齐的板块束；运行期不再触碰 source（与 TemplateBundle 同思路）。 */
export interface BlockBundle {
  readonly manifest: BlockManifest;
  readonly variant: BlockManifest['variants'][number];
  readonly html: string;
  readonly css: string;
  readonly script?: string;
  readonly familyTokens?: FamilyManifest['tokens'];
  /** 已核验的文件（块目录相对路径，含 block.json 之外的声明文件）。 */
  readonly files: readonly {
    readonly path: string;
    readonly bytes: number;
    readonly sha256: string;
  }[];
}

function blockInvalid(
  manifestPath: string,
  blockId: string,
  field: string,
  reason: string,
): Diagnostic {
  return diagnostic({
    code: 'block.invalid_manifest',
    severity: 'error',
    params: { blockId, field, reason },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function blockResource(
  manifestPath: string,
  blockId: string,
  resource: string,
  reason: string,
): Diagnostic {
  return diagnostic({
    code: 'block.resource_invalid',
    severity: 'error',
    params: { blockId, resource, reason },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function blockVersion(
  manifestPath: string,
  blockId: string,
  found: number,
  supported: number,
): Diagnostic {
  return diagnostic({
    code: 'block.version_unsupported',
    severity: 'error',
    params: { blockId, found, supported },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** 校验块级与变体级可选 preview 缩略图路径：相对路径合法性 + 若磁盘存在则禁符号链接越界。 */
export async function validatePreviewResources(
  source: ResourceSource,
  rootPath: string,
  versionDir: string,
  manifestPath: string,
  blockId: string,
  previews: readonly (BlockPreview | undefined)[],
): Promise<Diagnostic | null> {
  const seen = new Set<string>();
  for (const preview of previews) {
    for (const candidate of collectPreviewPaths(preview)) {
      if (seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      if (validateRelativePath(candidate) !== null) {
        return blockResource(manifestPath, blockId, candidate, 'invalid-path');
      }
      const fullPath = `${versionDir}/${candidate}`;
      if (validateRelativePath(fullPath) !== null) {
        return blockResource(manifestPath, blockId, candidate, 'invalid-path');
      }
      const fileStat = await source.statFile(fullPath);
      if (fileStat === null) {
        continue;
      }
      if (fileStat !== 'file') {
        return blockResource(manifestPath, blockId, candidate, 'not-file');
      }
      const fileResolved = await source.realpath(fullPath);
      if (fileResolved === null || !isWithinRoot(rootPath, fileResolved)) {
        return blockResource(manifestPath, blockId, candidate, 'escape');
      }
    }
  }
  return null;
}

/** 加载一个板块；族清单无效时整单失败（族错误是块可加载的前提）。 */
export async function loadBlock(
  source: ResourceSource,
  ref: BlockRef,
): Promise<Result<BlockBundle>> {
  const loaded = await loadBlockBundles(source, ref, false);
  if (!loaded.ok) {
    return loaded;
  }
  const bundle = loaded.value[0];
  if (bundle === undefined) {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(
          `blocks/${ref.blockId}/${ref.version}/${BLOCK_MANIFEST_FILE}`,
          ref.blockId,
          'variants',
          'variant-missing',
        ),
      ],
    };
  }
  return { ok: true, value: bundle };
}

/** Load every declared variant using the same manifest and resource validation as loadBlock. */
export async function loadBlockVariants(
  source: ResourceSource,
  ref: Omit<BlockRef, 'variantId'>,
  options: {
    approvedOnly?: boolean;
    preloadedFamily?: FamilyManifest;
    preloadedRootPath?: string;
  } = {},
): Promise<Result<readonly BlockBundle[]>> {
  return loadBlockBundles(
    source,
    ref,
    true,
    options.approvedOnly,
    options.preloadedFamily,
    options.preloadedRootPath,
  );
}

async function loadBlockBundles(
  source: ResourceSource,
  ref: BlockRef,
  allVariants: boolean,
  approvedOnly = false,
  preloadedFamily?: FamilyManifest,
  preloadedRootPath?: string,
): Promise<Result<BlockBundle[]>> {
  try {
    return await readBlockBundles(
      source,
      ref,
      allVariants,
      approvedOnly,
      preloadedFamily,
      preloadedRootPath,
    );
  } catch (error) {
    // 来源实现的意外故障按 `io` 收敛（diagnostics.md §6.11 的 resource_invalid 原因枚举）；
    // 具体资源定位不到时退回 block.json 本身。
    const message = error instanceof Error ? error.message : '';
    const reason = message === 'escape' || message === 'not-file' ? message : 'io';
    return {
      ok: false,
      diagnostics: [
        blockResource(
          `blocks/${ref.blockId}/${ref.version}/block.json`,
          ref.blockId,
          BLOCK_MANIFEST_FILE,
          reason,
        ),
      ],
    };
  }
}

async function readBlockBundles(
  source: ResourceSource,
  ref: BlockRef,
  allVariants: boolean,
  approvedOnly: boolean,
  preloadedFamily?: FamilyManifest,
  preloadedRootPath?: string,
): Promise<Result<BlockBundle[]>> {
  const family =
    preloadedFamily !== undefined
      ? ({ ok: true, value: preloadedFamily } as const)
      : await loadStyleFamily(source);
  if (!family.ok) {
    return family;
  }

  const entry = family.value.blocks.find(
    (candidate) => candidate.id === ref.blockId && candidate.version === ref.version,
  );
  if (entry === undefined) {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(`${BLOCK_MANIFEST_FILE}`, ref.blockId, 'family.blocks', 'not-registered'),
      ],
    };
  }

  const versionDir = `blocks/${ref.blockId}/${ref.version}`;
  const manifestPath = `${versionDir}/${BLOCK_MANIFEST_FILE}`;
  const stat = await source.statFile(manifestPath);
  if (stat === null) {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-missing'),
      ],
    };
  }
  if (stat !== 'file') {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'not-file')],
    };
  }
  const rootPath = preloadedRootPath ?? (await source.rootPath());
  const resolved = await source.realpath(manifestPath);
  if (resolved === null || !isWithinRoot(rootPath, resolved)) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'escape')],
    };
  }
  const manifestBytes = await source.readFile(manifestPath);
  if (manifestBytes === null) {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-missing'),
      ],
    };
  }
  const manifestText = decodeUtf8(manifestBytes);
  if (manifestText === null) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'encoding')],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(manifestText);
  } catch {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(manifestPath, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-parse'),
      ],
    };
  }

  const candidate = raw as { provenance?: { status?: unknown } | null } | null;
  if (approvedOnly && candidate?.provenance?.status !== 'approved') {
    return { ok: true, value: [] };
  }

  const loose = raw as { manifestVersion?: unknown; renderContractVersion?: unknown };
  if (
    typeof loose.manifestVersion === 'number' &&
    loose.manifestVersion !== BLOCK_RESOURCE_MANIFEST_VERSION
  ) {
    return {
      ok: false,
      diagnostics: [
        blockVersion(
          manifestPath,
          ref.blockId,
          loose.manifestVersion,
          BLOCK_RESOURCE_MANIFEST_VERSION,
        ),
      ],
    };
  }
  if (
    typeof loose.renderContractVersion === 'number' &&
    !SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS.includes(loose.renderContractVersion as 3 | 4)
  ) {
    return {
      ok: false,
      diagnostics: [
        blockVersion(
          manifestPath,
          ref.blockId,
          loose.renderContractVersion,
          BLOCK_RESOURCE_RENDER_CONTRACT_VERSION,
        ),
      ],
    };
  }

  const parsed = BlockManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? '';
    return {
      ok: false,
      diagnostics: [
        blockInvalid(manifestPath, ref.blockId, field || BLOCK_MANIFEST_FILE, 'schema'),
      ],
    };
  }
  const manifest = parsed.data;

  if (manifest.id !== ref.blockId) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'id', 'id-mismatch')],
    };
  }
  if (manifest.version !== ref.version) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'version', 'version-mismatch')],
    };
  }
  if (manifest.styleFamilyId !== family.value.id) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'styleFamilyId', 'family-mismatch')],
    };
  }
  if (manifest.familyVersion !== family.value.version) {
    return {
      ok: false,
      diagnostics: [
        blockInvalid(manifestPath, ref.blockId, 'familyVersion', 'family-version-mismatch'),
      ],
    };
  }
  if (manifest.digest !== entry.digest) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'digest', 'digest-mismatch')],
    };
  }
  // 自洽性复核（冲突会话加固 2026-11-03 并入）：内容被篡改但 digest 值原样保留时，
  // 仅对照族登记值会漏过；按 §16.4 对现内容重算摘要即可识破。
  if (manifest.digest !== computeManifestDigest(manifest)) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'digest', 'digest-mismatch')],
    };
  }

  const structural = validateBlockManifestStructure(manifest);
  if (structural.length > 0) {
    return { ok: false, diagnostics: structural };
  }

  const soleVariant = manifest.variants[0];
  if (soleVariant === undefined) {
    return {
      ok: false,
      diagnostics: [blockInvalid(manifestPath, ref.blockId, 'variants', 'variant-missing')],
    };
  }
  let variants = manifest.variants;
  if (!allVariants) {
    let variant = soleVariant;
    if (manifest.variants.length > 1) {
      if (ref.variantId === undefined) {
        return {
          ok: false,
          diagnostics: [blockInvalid(manifestPath, ref.blockId, 'variants', 'variant-ambiguous')],
        };
      }
      const selected = manifest.variants.find((candidate) => candidate.id === ref.variantId);
      if (selected === undefined) {
        return {
          ok: false,
          diagnostics: [blockInvalid(manifestPath, ref.blockId, 'variants', 'variant-missing')],
        };
      }
      variant = selected;
    } else if (ref.variantId !== undefined && ref.variantId !== variant.id) {
      return {
        ok: false,
        diagnostics: [blockInvalid(manifestPath, ref.blockId, 'variants', 'variant-missing')],
      };
    }
    variants = [variant];
  }

  const previewError = await validatePreviewResources(
    source,
    rootPath,
    versionDir,
    manifestPath,
    ref.blockId,
    [manifest.preview, ...manifest.variants.map((variant) => variant.preview)],
  );
  if (previewError !== null) {
    return { ok: false, diagnostics: [previewError] };
  }

  const bundles: BlockBundle[] = [];
  for (const variant of variants) {
    const files: { path: string; bytes: number; sha256: string }[] = [];
    const texts: { html: string; css: string; script?: string } = { html: '', css: '' };

    for (const [key, declared] of Object.entries({
      html: variant.files.html,
      css: variant.files.css,
      ...(variant.files.script !== undefined ? { script: variant.files.script } : {}),
    })) {
      if (validateRelativePath(declared.path) !== null) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'invalid-path')],
        };
      }
      const fullPath = `${versionDir}/${declared.path}`;
      if (validateRelativePath(fullPath) !== null) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'invalid-path')],
        };
      }
      const fileStat = await source.statFile(fullPath);
      if (fileStat === null) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'missing')],
        };
      }
      if (fileStat !== 'file') {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'not-file')],
        };
      }
      const fileResolved = await source.realpath(fullPath);
      if (fileResolved === null || !isWithinRoot(rootPath, fileResolved)) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'escape')],
        };
      }
      const bytes = await source.readFile(fullPath);
      if (bytes === null) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'missing')],
        };
      }
      if (bytes.byteLength !== declared.bytes) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'bytes')],
        };
      }
      if (computeFileSha256(bytes) !== declared.sha256) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'sha256')],
        };
      }
      const text = decodeUtf8(bytes);
      if (text === null) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, declared.path, 'encoding')],
        };
      }
      if (key === 'html') {
        texts.html = text;
      } else if (key === 'css') {
        texts.css = text;
      } else {
        texts.script = text;
      }
      files.push({ path: declared.path, bytes: bytes.byteLength, sha256: declared.sha256 });
    }

    for (const font of manifest.fonts) {
      if (!family.value.fonts.some((familyFont) => familyFont.id === font.id)) {
        return {
          ok: false,
          diagnostics: [blockResource(manifestPath, ref.blockId, font.id, 'font-missing')],
        };
      }
    }

    bundles.push({
      manifest,
      variant,
      html: texts.html,
      css: texts.css,
      ...(texts.script !== undefined ? { script: texts.script } : {}),
      familyTokens: family.value.tokens,
      files,
    });
  }
  return { ok: true, value: bundles };
}

/** 供测试与 registry 复用：参数值是否符合节点约束（转发，保持单一实现）。 */
export function conformsToParamsNode(node: ParamsNode, value: unknown): boolean {
  return validateParamsValue(node, value);
}
