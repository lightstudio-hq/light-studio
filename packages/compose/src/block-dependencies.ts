import type {
  BlockDependencySet,
  BlockEntityReference,
  BlockSourceSnapshot,
  ScopedSourceFile,
  Sha256Hex,
  SourceFingerprintScope,
} from '@psb/core-schema';
import { canonicalJson, pageDigest } from '@psb/project-io';

import { computeSourceFingerprints, rendererFingerprint } from './fingerprints.js';

export function valueDigest(value: unknown, sha256Hex: Sha256Hex): string {
  return sha256Hex(new TextEncoder().encode(canonicalJson(value)));
}

export function blockSnapshotDigest(snapshot: BlockSourceSnapshot, sha256Hex: Sha256Hex): string {
  return valueDigest(
    {
      ...snapshot,
      resources: snapshot.resources.map(
        ({ resolveParams: _resolveParams, ...resource }) => resource,
      ),
    },
    sha256Hex,
  );
}

export function createBlockSourceSnapshot(snapshot: BlockSourceSnapshot): BlockSourceSnapshot {
  const { resources, ...content } = snapshot;
  const copied: BlockSourceSnapshot = {
    ...structuredClone(content),
    resources: resources.map(({ resolveParams, ...resource }) => ({
      ...structuredClone(resource),
      resolveParams,
    })),
  };
  const freeze = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  };
  freeze(copied);
  return copied;
}

export class BlockDependencies {
  private readonly entries = new Map<string, ScopedSourceFile>();
  private readonly references = new Map<string, BlockEntityReference>();
  private readonly assets = new Set<string>();
  private readonly works = new Set<string>();
  private readonly collections = new Set<string>();

  constructor(
    private readonly snapshot: BlockSourceSnapshot,
    private readonly sha256Hex: Sha256Hex,
  ) {}

  add(scope: SourceFingerprintScope, path: string, value: unknown): void {
    this.file({ scope, path, sha256: valueDigest(value, this.sha256Hex) });
  }

  file(entry: ScopedSourceFile): void {
    if (
      !/^[a-zA-Z0-9._/-]+$/.test(entry.path) ||
      entry.path.startsWith('/') ||
      entry.path.split('/').includes('..') ||
      entry.path.split('/').includes('originals')
    ) {
      throw new Error('Invalid block dependency path');
    }
    const key = `${entry.scope}:${entry.path}`;
    const previous = this.entries.get(key);
    if (previous !== undefined && previous.sha256 !== entry.sha256)
      throw new Error('Conflicting block dependency');
    this.entries.set(key, entry);
  }

  reference(reference: BlockEntityReference): void {
    this.references.set(canonicalJson(reference), reference);
  }

  consume(kind: 'asset' | 'work' | 'collection', entityId: string): void {
    if (kind === 'asset') this.assets.add(entityId);
    if (kind === 'work') this.works.add(entityId);
    if (kind === 'collection') this.collections.add(entityId);
  }

  merge(other: BlockDependencySet): void {
    for (const entry of other.entries) this.file(entry);
    for (const reference of other.references) this.reference(reference);
    for (const id of other.assetIds) this.consume('asset', id);
    for (const id of other.workIds) this.consume('work', id);
    for (const id of other.collectionIds) this.consume('collection', id);
  }

  finish(): BlockDependencySet {
    this.file({
      scope: 'renderer',
      path: 'renderer/version',
      sha256: rendererFingerprint(
        this.snapshot.renderContractVersion,
        this.snapshot.toolVersion,
        this.sha256Hex,
      ),
    });
    const entries = [...this.entries.values()].sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    );
    const references = [...this.references.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([, value]) => value);
    return {
      entries,
      references,
      assetIds: [...this.assets].sort(),
      workIds: [...this.works].sort(),
      collectionIds: [...this.collections].sort(),
      fingerprints: computeSourceFingerprints({
        sourceFiles: entries,
        toolVersion: this.snapshot.toolVersion,
        renderContractVersion: this.snapshot.renderContractVersion,
        sha256Hex: this.sha256Hex,
      }),
      digest: pageDigest(entries, this.sha256Hex),
    };
  }
}
