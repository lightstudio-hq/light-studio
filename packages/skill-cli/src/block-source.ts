import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { createBlockSourceSnapshot } from '@psb/compose';
import type {
  BlockResourceView,
  BlockSourceSnapshot,
  Diagnostic,
  DesignBlockInstance,
  StyleFamilyReference,
  ScopedSourceFile,
  PageV2,
} from '@psb/core-schema';
import { sha256Hex } from '@psb/media';
import type {
  BlockOutputFile,
  BlockRenderBundle,
  RuntimeVendorAsset,
  RuntimeVendorId,
  RuntimeVendorMap,
} from '@psb/site-runtime';
import {
  canonicalJson,
  createProjectBlocksReader,
  readPageDocuments,
  readProjectDocument,
  readSchemaVersion,
  writeFrontMatter,
} from '@psb/project-io';
import {
  blockResourceView,
  computeManifestDigest,
  isWithinRoot,
  loadBlock,
  loadProjectBlock,
  loadProjectBlocksCatalog,
  loadStyleFamily,
  projectBlockResourceView,
  type ResourceSource,
} from '@psb/templates';

import { schemaError, versionError, type CliFailure } from './errors.js';
import { loadAssetFiles, loadContentTolerant } from './project.js';

export async function isBlockProject(root: string): Promise<boolean> {
  if ((await readSchemaVersion(root)) !== 2) return false;
  const raw = JSON.parse(
    (await readFile(join(root, 'project.json'), 'utf8')).replace(/^\uFEFF/u, ''),
  ) as { site?: { styleFamily?: unknown } };
  return raw.site?.styleFamily !== undefined;
}

export function createNodeResourceSource(root: string): ResourceSource {
  const absent = (error: unknown): boolean =>
    ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  return {
    async rootPath() {
      return realpath(root);
    },
    async readFile(path) {
      try {
        return new Uint8Array(await readFile(join(root, path)));
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
    async statFile(path) {
      try {
        const value = await stat(join(root, path));
        return value.isFile() ? 'file' : value.isDirectory() ? 'directory' : 'other';
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
    async listDir(path) {
      try {
        return (await readdir(join(root, path))).sort();
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
    async realpath(path) {
      try {
        return await realpath(join(root, path));
      } catch (error) {
        if (absent(error)) return null;
        throw error;
      }
    },
  };
}

/** 从官方风格族目录收集全部官方板块 ID，供站点私有板块防重名校验使用。 */
export async function collectOfficialBlockIds(
  familyRoots: readonly string[] = [],
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const familyRoot of familyRoots) {
    const result = await loadStyleFamily(createNodeResourceSource(familyRoot));
    if (!result.ok) continue;
    for (const entry of result.value.blocks) {
      ids.add(entry.id);
    }
  }
  return ids;
}

/** 受支持的离线运行时厂商脚本在宿主 `runtimeVendorRoots` 下的相对路径映射。 */
export const RUNTIME_VENDOR_RELATIVE_PATHS: Readonly<Record<RuntimeVendorId, string>> = {
  three: 'three/three.min.js',
};

/**
 * 从宿主注入的 `runtimeVendorRoots` 按序探查并读取离线运行时厂商脚本（例如 `three/three.min.js`）。
 * 经 `realpath` 校验严禁逃逸对应 root 目录；返回内容寻址字节与 SHA-256 映射，供 CLI / Studio / 截图脚本复用。
 */
export async function loadRuntimeVendors(
  vendorRoots: readonly string[] = [],
  requested?: readonly RuntimeVendorId[],
): Promise<RuntimeVendorMap> {
  const absent = (error: unknown): boolean =>
    ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  const targets: readonly RuntimeVendorId[] =
    requested ?? (Object.keys(RUNTIME_VENDOR_RELATIVE_PATHS) as RuntimeVendorId[]);
  const result: Partial<Record<RuntimeVendorId, RuntimeVendorAsset>> = {};
  for (const vendorId of targets) {
    if (result[vendorId] !== undefined) continue;
    const relativePath = RUNTIME_VENDOR_RELATIVE_PATHS[vendorId];
    for (const root of vendorRoots) {
      let rootReal: string;
      try {
        rootReal = await realpath(root);
      } catch (error) {
        if (absent(error)) continue;
        throw error;
      }
      const candidate = join(root, ...relativePath.split('/'));
      let fileStat;
      try {
        fileStat = await stat(candidate);
      } catch (error) {
        if (absent(error)) continue;
        throw error;
      }
      if (!fileStat.isFile()) continue;
      let fileReal: string;
      try {
        fileReal = await realpath(candidate);
      } catch (error) {
        if (absent(error)) continue;
        throw error;
      }
      if (!isWithinRoot(rootReal, fileReal)) continue;
      const bytes = new Uint8Array(await readFile(fileReal));
      if (bytes.byteLength === 0) continue;
      result[vendorId] = { bytes, sha256: sha256Hex(bytes) };
      break;
    }
  }
  return result;
}

export async function loadBlockSource(
  root: string,
  options: {
    readonly toolVersion: string;
    readonly resources?: readonly BlockResourceView[];
    readonly pageOverride?: PageV2;
    readonly productionStyleFamilyRoots?: readonly string[];
    readonly runtimeVendorRoots?: readonly string[];
    readonly scanAllProjectBlocks?: boolean;
  },
): Promise<
  | {
      readonly ok: true;
      readonly snapshot: BlockSourceSnapshot;
      readonly sourceFiles: readonly ScopedSourceFile[];
      readonly diagnostics: readonly Diagnostic[];
      readonly bundles: readonly BlockRenderBundle[];
      readonly runtimeVendors: RuntimeVendorMap;
    }
  | { readonly ok: false; readonly failure: CliFailure }
> {
  const document = await readProjectDocument(root);
  if (!document.ok)
    return {
      ok: false,
      failure: versionError({
        found: Number(document.diagnostics[0]?.params['found'] ?? 3),
        supported: 2,
      }),
    };
  if (document.value.kind !== 'v2')
    return {
      ok: false,
      failure: schemaError([
        { path: 'schemaVersion', expected: '2', received: '1', sourceFile: 'project.json' },
      ]),
    };
  const content = await loadContentTolerant(root, { skipPages: true });
  if (content.issues.length > 0) return { ok: false, failure: schemaError(content.issues) };
  const documents = await readPageDocuments(root);
  if (documents.some((page) => page.kind !== 'v2'))
    return {
      ok: false,
      failure: schemaError([
        { path: 'layout', expected: 'blocks', received: 'v1', sourceFile: 'content/pages' },
      ]),
    };
  const pages = documents.flatMap((page) =>
    page.kind === 'v2'
      ? [options.pageOverride?.id === page.value.id ? options.pageOverride : page.value]
      : [],
  );
  const sourceFiles: ScopedSourceFile[] = [
    {
      path: 'project.json',
      scope: 'project',
      sha256: sha256Hex(new TextEncoder().encode(canonicalJson(document.value.rawDocument))),
    },
    ...content.value.sourceFiles.filter((file) => file.path !== 'project.json'),
    ...documents.map((page) => ({
      path: relative(root, page.path).replaceAll('\\', '/'),
      sha256: sha256Hex(
        new TextEncoder().encode(
          (page.kind === 'v2' && options.pageOverride?.id === page.value.id
            ? writeFrontMatter(options.pageOverride, page.body)
            : page.rawText
          ).replace(/\r\n?/gu, '\n'),
        ),
      ),
      scope: 'content' as const,
    })),
  ];
  const resources: BlockResourceView[] = [...(options.resources ?? [])];
  const bundles: BlockRenderBundle[] = [];
  const diagnostics: Diagnostic[] = [];
  const runtimeVendorMap: Partial<Record<RuntimeVendorId, RuntimeVendorAsset>> = {};
  const probedVendors = new Set<RuntimeVendorId>();
  const ensureRuntimeVendors = async (
    ids: readonly RuntimeVendorId[] | undefined,
  ): Promise<void> => {
    if (ids === undefined || ids.length === 0) return;
    const missing = ids.filter((id) => !probedVendors.has(id));
    if (missing.length === 0) return;
    for (const id of missing) probedVendors.add(id);
    const loaded = await loadRuntimeVendors(options.runtimeVendorRoots ?? [], missing);
    for (const id of missing) {
      const asset = loaded[id];
      if (asset !== undefined) runtimeVendorMap[id] = asset;
    }
  };
  const project = document.value.value;
  const hasDetails = content.value.works.some(
    (work) =>
      !work.withdrawn &&
      Object.values(project.addresses).some((addresses) => addresses[work.id] !== undefined),
  );
  const activePages = pages.filter(
    (page) =>
      !page.withdrawn &&
      (page.kind !== 'detail-preset' || hasDetails || options.pageOverride?.id === page.id),
  );
  const groups = new Map<
    string,
    { reference: StyleFamilyReference; pageId: string; blocks: DesignBlockInstance[] }
  >();
  const projectBlockRefs = new Map<
    string,
    { readonly blockId: string; readonly version: string; readonly variantId: string }
  >();
  if (options.resources === undefined)
    for (const page of activePages)
      for (const instance of page.layout.blocks) {
        if (instance.source === 'project') {
          const key = `${instance.blockId}/${instance.blockVersion}/${instance.variantId}`;
          if (!projectBlockRefs.has(key)) {
            projectBlockRefs.set(key, {
              blockId: instance.blockId,
              version: instance.blockVersion,
              variantId: instance.variantId,
            });
          }
          continue;
        }
        if (instance.source !== 'design') continue;
        const reference = instance.family ?? project.site.styleFamily;
        if (reference === null) continue; // The resolver reports the missing source on the block.
        const key = `${reference.id}/${reference.version}/${reference.digest}`;
        const group = groups.get(key);
        if (group === undefined)
          groups.set(key, { reference, pageId: page.id, blocks: [instance] });
        else group.blocks.push(instance);
      }

  const officialBlockIds = await collectOfficialBlockIds(options.productionStyleFamilyRoots ?? []);
  const productionFamilies = new Map<string, string>();
  if (groups.size > 0)
    for (const candidate of options.productionStyleFamilyRoots ?? []) {
      const result = await loadStyleFamily(createNodeResourceSource(candidate));
      if (result.ok && result.value.provenance.status === 'approved') {
        const { id, version, digest } = result.value;
        productionFamilies.set(`${id}/${version}/${digest}`, candidate);
      }
    }

  for (const [key, { reference, pageId, blocks }] of groups) {
    let resourceRoot = join(root, 'templates', 'style-families', reference.id, reference.version);
    if (options.productionStyleFamilyRoots !== undefined) {
      resourceRoot = productionFamilies.get(key) ?? '';
      if (resourceRoot === '')
        return {
          ok: false,
          failure: {
            errorKind: 'diagnostics',
            diagnostics: [
              {
                code: 'block.incompatible',
                severity: 'error',
                params: { blockId: reference.id, reason: 'family-unavailable' },
                target: { kind: 'page', id: options.pageOverride?.id ?? pageId },
              },
            ],
          },
        };
    }
    const source = createNodeResourceSource(resourceRoot);
    const family = await loadStyleFamily(source);
    if (!family.ok) diagnostics.push(...family.diagnostics);
    else if (
      family.value.digest !== reference.digest ||
      family.value.id !== reference.id ||
      family.value.version !== reference.version
    ) {
      diagnostics.push({
        code: 'block.resource_invalid',
        severity: 'error',
        params: { blockId: reference.id, resource: 'family.json', reason: 'digest-mismatch' },
        target: {
          kind: 'artifact',
          id: `templates/style-families/${reference.id}/${reference.version}/family.json`,
        },
      });
    } else if (family.value.provenance.status !== 'approved') {
      diagnostics.push({
        code: 'block.invalid_manifest',
        severity: 'error',
        params: { blockId: reference.id, field: 'provenance', reason: 'not-registered' },
        target: { kind: 'artifact', id: 'family.json' },
      });
    } else {
      const loaded = new Set<string>();
      const exact = blocks.some((instance) => instance.family !== undefined);
      for (const instance of blocks) {
        const blockKey = `${instance.blockId}/${instance.blockVersion}/${instance.variantId}`;
        if (loaded.has(blockKey)) continue;
        loaded.add(blockKey);
        const block = await loadBlock(source, {
          blockId: instance.blockId,
          version: instance.blockVersion,
          variantId: instance.variantId,
        });
        if (!block.ok) {
          diagnostics.push(...block.diagnostics);
          continue;
        }
        const prefix = `templates/style-families/${exact ? key : `${reference.id}/${reference.version}`}`;
        const files: ScopedSourceFile[] = block.value.files.map((file) => ({
          path: `${prefix}/blocks/${instance.blockId}/${instance.blockVersion}/${file.path}`,
          scope: 'templates',
          sha256: file.sha256,
        }));
        files.push({
          path: `${prefix}/tokens`,
          scope: 'templates',
          sha256: computeManifestDigest(family.value.tokens),
        });
        for (const used of block.value.manifest.fonts) {
          const font = family.value.fonts.find((candidate) => candidate.id === used.id);
          if (font !== undefined) {
            files.push({
              path: `${prefix}/${font.path}`,
              scope: 'templates',
              sha256: font.sha256,
            });
            const license = await source.readFile(font.license);
            if (license !== null)
              files.push({
                path: `${prefix}/${font.license}`,
                scope: 'templates',
                sha256: sha256Hex(license),
              });
          }
        }
        const runtimeFiles: Record<string, BlockOutputFile> = {};
        for (const used of block.value.manifest.fonts) {
          const font = family.value.fonts.find((candidate) => candidate.id === used.id);
          if (font === undefined) continue;
          const bytes = await source.readFile(font.path);
          if (bytes !== null)
            runtimeFiles[font.path] = {
              kind: 'font',
              bytes,
              sha256: font.sha256,
              path: 'assets/' + font.sha256 + '.' + (font.path.split('.').at(-1) ?? 'woff2'),
            };
        }
        await ensureRuntimeVendors(block.value.variant.runtimeAssets);
        for (const vendorId of block.value.variant.runtimeAssets ?? []) {
          const vendor = runtimeVendorMap[vendorId];
          if (vendor !== undefined) {
            files.push({
              path: `runtime-vendors/${RUNTIME_VENDOR_RELATIVE_PATHS[vendorId]}`,
              scope: 'templates',
              sha256: vendor.sha256,
            });
          }
        }
        resources.push(
          blockResourceView(block.value, {
            admission: 'production-approved',
            familyDigest: reference.digest,
            adapterVersion: block.value.manifest.provenance.adapted?.adapterVersion ?? 'native',
            files,
          }),
        );
        const resource = resources.at(-1);
        const scriptFile = block.value.variant.files.script;
        const officialEnhancement =
          options.productionStyleFamilyRoots !== undefined &&
          block.value.manifest.provenance.status === 'approved' &&
          block.value.script !== undefined &&
          scriptFile !== undefined
            ? {
                source: block.value.script,
                sha256: scriptFile.sha256,
                admission: 'host-reviewed' as const,
                motion: Boolean(block.value.variant.layoutBehavior?.viewportEffects),
              }
            : undefined;
        if (resource !== undefined)
          bundles.push({
            bundle: block.value,
            resource,
            files: runtimeFiles,
            ...(officialEnhancement === undefined ? {} : { enhancement: officialEnhancement }),
          });
        for (const file of files) {
          if (
            !sourceFiles.some(
              (candidate) => candidate.scope === file.scope && candidate.path === file.path,
            )
          )
            sourceFiles.push(file);
        }
      }
    }
  }
  const projectBlocksReader = createProjectBlocksReader(root);
  if (options.resources === undefined && options.scanAllProjectBlocks === true) {
    const catalog = await loadProjectBlocksCatalog(projectBlocksReader, { officialBlockIds });
    diagnostics.push(...catalog.diagnostics);
    for (const entry of catalog.blocks) {
      for (const file of entry.files) {
        if (
          !sourceFiles.some(
            (candidate) => candidate.scope === file.scope && candidate.path === file.path,
          )
        ) {
          sourceFiles.push(file);
        }
      }
    }
  }
  if (options.resources === undefined && projectBlockRefs.size > 0) {
    for (const ref of projectBlockRefs.values()) {
      const loaded = await loadProjectBlock(projectBlocksReader, ref, { officialBlockIds });
      if (!loaded.ok) {
        diagnostics.push(...loaded.diagnostics);
        continue;
      }
      await ensureRuntimeVendors(loaded.value.bundle.variant.runtimeAssets);
      const baseResource = projectBlockResourceView(loaded.value);
      const vendorSourceFiles: ScopedSourceFile[] = [];
      for (const vendorId of loaded.value.bundle.variant.runtimeAssets ?? []) {
        const vendor = runtimeVendorMap[vendorId];
        if (vendor !== undefined) {
          vendorSourceFiles.push({
            path: `runtime-vendors/${RUNTIME_VENDOR_RELATIVE_PATHS[vendorId]}`,
            scope: 'templates',
            sha256: vendor.sha256,
          });
        }
      }
      const resource: BlockResourceView =
        vendorSourceFiles.length === 0
          ? baseResource
          : { ...baseResource, files: [...baseResource.files, ...vendorSourceFiles] };
      resources.push(resource);
      const script = loaded.value.bundle.script;
      const scriptSha256 = loaded.value.scriptSha256;
      bundles.push({
        bundle: loaded.value.bundle,
        resource,
        ...(script !== undefined && scriptSha256 !== undefined
          ? {
              enhancement: {
                source: script,
                sha256: scriptSha256,
                admission: 'project-guarded' as const,
                motion: Boolean(loaded.value.bundle.variant.layoutBehavior?.viewportEffects),
              },
            }
          : {}),
      });
      for (const file of resource.files) {
        if (
          !sourceFiles.some(
            (candidate) => candidate.scope === file.scope && candidate.path === file.path,
          )
        ) {
          sourceFiles.push(file);
        }
      }
    }
  }
  return {
    ok: true,
    diagnostics,
    bundles,
    runtimeVendors: runtimeVendorMap,
    sourceFiles,
    snapshot: createBlockSourceSnapshot({
      project: document.value.value,
      pages,
      works: content.value.works,
      assets: content.value.assets,
      collections: content.value.collections,
      resources,
      assetFiles: await loadAssetFiles(root, content.value.assets),
      toolVersion: options.toolVersion,
      renderContractVersion: 3,
    }),
  };
}
