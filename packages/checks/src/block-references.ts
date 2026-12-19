import { DIAGNOSTIC_CODES } from '@psb/core-schema';
import type { BlockEntityReference, BlockSourceSnapshot, Diagnostic } from '@psb/core-schema';

export type BlockDeletion = {
  readonly kind: 'asset' | 'work' | 'collection' | 'instance';
  readonly id: string;
  readonly pageId?: string;
};

function emit(
  code: Diagnostic['code'],
  params: Diagnostic['params'],
  target: Diagnostic['target'],
): Diagnostic {
  return {
    code,
    severity: DIAGNOSTIC_CODES.find((spec) => spec.code === code)?.severity ?? 'error',
    params,
    target,
  };
}

export function checkBlockDeletion(
  snapshot: Pick<BlockSourceSnapshot, 'works' | 'collections' | 'pages'>,
  references: readonly BlockEntityReference[],
  deletion: BlockDeletion,
): Diagnostic[] {
  const incoming = references.filter(
    (reference) =>
      reference.kind === deletion.kind &&
      reference.entityId === deletion.id &&
      (deletion.kind !== 'instance' || reference.targetPageId === deletion.pageId) &&
      !(
        deletion.kind === 'instance' &&
        reference.pageId === deletion.pageId &&
        reference.instanceId === deletion.id
      ),
  );
  const diagnostics: Diagnostic[] = [];
  if (deletion.kind === 'asset') {
    const works = snapshot.works.filter((work) => {
      if (work.kind === 'single') {
        return work.assetId === deletion.id;
      }
      if (work.members.includes(deletion.id) || work.coverAssetId === deletion.id) {
        return true;
      }
      if (Object.hasOwn(work.sceneNotes, deletion.id)) {
        return true;
      }
      return (
        work.sceneNotesLocalized !== undefined &&
        Object.hasOwn(work.sceneNotesLocalized, deletion.id)
      );
    });
    const ids = [
      ...new Set([
        ...works.map((work) => work.id),
        ...incoming.map((reference) => reference.pageId),
      ]),
    ].sort();
    if (ids.length > 0)
      diagnostics.push(
        emit(
          'media.delete_blocked_by_reference',
          { assetId: deletion.id, count: ids.length, ids: ids.join(',') },
          { kind: 'asset', id: deletion.id },
        ),
      );
  } else if (deletion.kind === 'collection') {
    const ids = [...new Set(incoming.map((reference) => reference.pageId))].sort();
    if (ids.length > 0)
      diagnostics.push(
        emit(
          'collection.delete_blocked_by_page',
          { collectionId: deletion.id, count: ids.length, ids: ids.join(',') },
          { kind: 'collection', id: deletion.id },
        ),
      );
    const children = snapshot.collections
      .filter((collection) => collection.parentId === deletion.id)
      .map((collection) => collection.id)
      .sort();
    if (children.length > 0)
      diagnostics.push(
        emit(
          'collection.has_children',
          { collectionId: deletion.id, count: children.length, ids: children.join(',') },
          { kind: 'collection', id: deletion.id },
        ),
      );
  } else {
    for (const reference of incoming)
      diagnostics.push(
        emit(
          'block.binding_missing',
          {
            blockId: reference.blockId,
            instanceId: reference.instanceId,
            inputName: reference.inputName,
            entityId: deletion.id,
            kind: deletion.kind,
          },
          { kind: 'page', id: reference.pageId },
        ),
      );
  }
  return diagnostics;
}
