import type { BlockResourceView, Params, ScopedSourceFile } from '@psb/core-schema';

import { validateParamsValue, type ParamsNode } from './block-manifest.js';

export function mergeParamsDefaults(node: ParamsNode, value: unknown): unknown {
  switch (node.type) {
    case 'object': {
      const inputRecord =
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {};
      const merged: Record<string, unknown> =
        node.default !== undefined ? structuredClone(node.default) : {};
      for (const key of Object.keys(inputRecord)) {
        if (key === '__proto__') continue;
        const explicit = inputRecord[key];
        if (explicit !== undefined) {
          merged[key] = structuredClone(explicit);
        }
      }
      for (const [key, propNode] of Object.entries(node.properties)) {
        if (key === '__proto__') continue;
        if (Object.hasOwn(merged, key) && merged[key] !== undefined) {
          merged[key] = mergeParamsDefaults(propNode, merged[key]);
          continue;
        }
        if (propNode.default !== undefined) {
          merged[key] = mergeParamsDefaults(propNode, structuredClone(propNode.default));
          continue;
        }
        if (propNode.type === 'object') {
          const nested = mergeParamsDefaults(propNode, {});
          if (
            typeof nested === 'object' &&
            nested !== null &&
            !Array.isArray(nested) &&
            Object.keys(nested).length > 0 &&
            validateParamsValue(propNode, nested)
          ) {
            merged[key] = nested;
          }
        }
      }
      return merged;
    }
    case 'array': {
      if (Array.isArray(value)) {
        return value.map((item) => mergeParamsDefaults(node.items, item));
      }
      if (value === undefined && node.default !== undefined) {
        return structuredClone(node.default).map((item) => mergeParamsDefaults(node.items, item));
      }
      return structuredClone(value);
    }
    default: {
      if (value !== undefined) {
        return structuredClone(value);
      }
      return node.default !== undefined ? structuredClone(node.default) : undefined;
    }
  }
}
import type { BlockBundle } from './block-load.js';

export function blockResourceView(
  bundle: BlockBundle,
  options: {
    readonly adapterVersion: string;
    readonly familyDigest?: string;
    readonly admission: BlockResourceView['admission'];
    readonly files?: readonly ScopedSourceFile[];
  },
): BlockResourceView {
  const { manifest, variant } = bundle;
  const schema = structuredClone(variant.paramsSchema);
  return {
    blockId: manifest.id,
    blockVersion: manifest.version,
    variantId: variant.id,
    styleFamilyId: manifest.styleFamilyId,
    familyVersion: manifest.familyVersion,
    ...(options.familyDigest === undefined ? {} : { familyDigest: options.familyDigest }),
    digest: manifest.digest,
    adapterVersion: options.adapterVersion,
    admission: manifest.provenance.status === 'approved' ? options.admission : 'review-only',
    pageKinds: [...manifest.pageKinds],
    inputs: structuredClone(manifest.inputs),
    contentRequirements: structuredClone(variant.contentRequirements ?? {}),
    ...(variant.header === undefined ? {} : { header: structuredClone(variant.header) }),
    ...(variant.defaultClickAction === undefined
      ? {}
      : { defaultClickAction: variant.defaultClickAction }),
    ...(variant.runtimeAssets === undefined ? {} : { runtimeAssets: [...variant.runtimeAssets] }),
    files:
      options.files ??
      bundle.files.map((file) => ({
        path: `templates/blocks/${manifest.id}/${manifest.version}/${file.path}`,
        sha256: file.sha256,
        scope: 'templates' as const,
      })),
    resolveParams(params: Params) {
      if (schema === undefined)
        return Object.keys(params).length === 0
          ? { ok: true, value: {} }
          : { ok: false, fields: Object.keys(params) };
      if (schema.type !== 'object' || !validateParamsValue(schema, params))
        return { ok: false, fields: ['$'] };
      return { ok: true, value: mergeParamsDefaults(schema, params) as Params };
    },
  };
}
