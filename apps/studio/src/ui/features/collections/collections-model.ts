/**
 * 合集编辑的纯计算（树展开、防成环、同级换位、分支折叠与合集内作品重排/移出）。
 */
import type { CollectionSummaryView } from '../../data/types.js';

export interface CollectionTreeRow {
  readonly collection: CollectionSummaryView;
  readonly depth: number;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly hasChildren?: boolean;
}

/**
 * 按同级 `order` 升序深度优先展开整棵合集树；order 相同按 id 稳住顺序。
 * 若数据里有断链节点（parentId 指向不存在的条目），一并挂到根层末尾兜底。
 */
export function treeRows(
  collections: readonly CollectionSummaryView[],
): readonly CollectionTreeRow[] {
  const byParent = new Map<string | null, CollectionSummaryView[]>();
  const knownIds = new Set(collections.map((collection) => collection.id));

  for (const collection of collections) {
    const bucketKey =
      collection.parentId !== null && knownIds.has(collection.parentId)
        ? collection.parentId
        : null;
    const list = byParent.get(bucketKey);
    if (list === undefined) {
      byParent.set(bucketKey, [collection]);
    } else {
      list.push(collection);
    }
  }

  for (const siblings of byParent.values()) {
    siblings.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }

  const rows: CollectionTreeRow[] = [];
  const visited = new Set<string>();

  function visit(parentId: string | null, depth: number): void {
    const siblings = byParent.get(parentId) ?? [];
    siblings.forEach((collection, index) => {
      if (visited.has(collection.id)) {
        return;
      }
      visited.add(collection.id);
      const children = byParent.get(collection.id) ?? [];
      rows.push({
        collection,
        depth,
        canMoveUp: index > 0,
        canMoveDown: index < siblings.length - 1,
        hasChildren: children.length > 0,
      });
      visit(collection.id, depth + 1);
    });
  }

  visit(null, 0);
  // 兜底：若存在全闭环孤立节点（没有任何节点 parentId 指向外部或根），按原排序挂到根层一次
  const remaining = [...collections].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  for (const collection of remaining) {
    if (visited.has(collection.id)) {
      continue;
    }
    const children = byParent.get(collection.id) ?? [];
    visited.add(collection.id);
    rows.push({
      collection,
      depth: 0,
      canMoveUp: false,
      canMoveDown: false,
      hasChildren: children.length > 0,
    });
  }
  return rows;
}

/** 按折叠集合 ID 过滤树行：隐藏处于已折叠节点下的所有后代。 */
export function filterVisibleTreeRows(
  rows: readonly CollectionTreeRow[],
  collapsedIds: ReadonlySet<string>,
): readonly CollectionTreeRow[] {
  if (collapsedIds.size === 0) {
    return rows;
  }
  const byId = new Map(rows.map((row) => [row.collection.id, row.collection]));
  return rows.filter((row) => {
    let cursor = row.collection.parentId;
    const seen = new Set<string>();
    while (cursor !== null && !seen.has(cursor)) {
      if (collapsedIds.has(cursor)) {
        return false;
      }
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return true;
  });
}

/** 默认选中的首个合集 id（按树展开第一条，空表返回 null）。 */
export function defaultSelectedCollectionId(
  collections: readonly CollectionSummaryView[],
): string | null {
  return treeRows(collections)[0]?.collection.id ?? null;
}

/** 从 `targetId` 沿 parentId 向下收集全部后代 id（带环路保护）。 */
export function descendantIds(
  collections: readonly CollectionSummaryView[],
  targetId: string,
): ReadonlySet<string> {
  const childrenOf = new Map<string, string[]>();
  for (const collection of collections) {
    if (collection.parentId === null) {
      continue;
    }
    const list = childrenOf.get(collection.parentId);
    if (list === undefined) {
      childrenOf.set(collection.parentId, [collection.id]);
    } else {
      list.push(collection.id);
    }
  }

  const descendants = new Set<string>();
  const queue = [...(childrenOf.get(targetId) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined || descendants.has(id)) {
      continue;
    }
    descendants.add(id);
    for (const childId of childrenOf.get(id) ?? []) {
      queue.push(childId);
    }
  }
  return descendants;
}

/** 换父候选校验：不可指向自己或自己的任何后代（防成环）。 */
export function canReparentTo(
  collections: readonly CollectionSummaryView[],
  targetId: string,
  candidateParentId: string | null,
): boolean {
  if (candidateParentId === null) {
    return true;
  }
  if (candidateParentId === targetId) {
    return false;
  }
  if (!collections.some((collection) => collection.id === candidateParentId)) {
    return false;
  }
  return !descendantIds(collections, targetId).has(candidateParentId);
}

/** 给 `<select>` 的换父候选列表（排除自身与所有后代）。 */
export function reparentOptions(
  collections: readonly CollectionSummaryView[],
  targetId: string,
): readonly { readonly id: string; readonly name: string }[] {
  const rows = treeRows(collections);
  const excluded = descendantIds(collections, targetId);
  return rows
    .filter((row) => row.collection.id !== targetId && !excluded.has(row.collection.id))
    .map((row) => ({ id: row.collection.id, name: row.collection.name }));
}

export interface OrderPatch {
  readonly id: string;
  readonly order: number;
}

/**
 * 同级上移 / 下移：把 `targetId` 与相邻兄弟的 `order` 互换。
 */
export function swapSiblings(
  collections: readonly CollectionSummaryView[],
  targetId: string,
  direction: 'up' | 'down',
): readonly OrderPatch[] {
  const target = collections.find((collection) => collection.id === targetId);
  if (target === undefined) {
    return [];
  }
  const siblings = collections
    .filter((collection) => collection.parentId === target.parentId)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const index = siblings.findIndex((sibling) => sibling.id === targetId);
  const neighborIndex = direction === 'up' ? index - 1 : index + 1;
  const neighbor = siblings[neighborIndex];
  if (index < 0 || neighbor === undefined) {
    return [];
  }
  if (target.order === neighbor.order) {
    const reordered = [...siblings];
    reordered[index] = neighbor;
    reordered[neighborIndex] = target;
    const patches: OrderPatch[] = [];
    reordered.forEach((sibling, nextOrder) => {
      if (sibling.order !== nextOrder) {
        patches.push({ id: sibling.id, order: nextOrder });
      }
    });
    return patches;
  }
  return [
    { id: target.id, order: neighbor.order },
    { id: neighbor.id, order: target.order },
  ];
}

/** 成员作品 id 翻译成作品标题（找不到时原样回落到 id）。 */
export function workLabel(
  works: readonly { readonly id: string; readonly title: string }[],
  workId: string,
): string {
  return works.find((work) => work.id === workId)?.title ?? workId;
}

/** 从合集成员列表移出指定作品（保持其余相对顺序）。 */
export function removeWorkFromList(workIds: readonly string[], workId: string): readonly string[] {
  return workIds.filter((id) => id !== workId);
}

/** 在合集内部把某件作品向前（left）或向后（right）移动一位。 */
export function moveWorkInList(
  workIds: readonly string[],
  workId: string,
  direction: 'left' | 'right',
): readonly string[] | null {
  const index = workIds.indexOf(workId);
  const swapIndex = direction === 'left' ? index - 1 : index + 1;
  if (index < 0 || swapIndex < 0 || swapIndex >= workIds.length) {
    return null;
  }
  const next = [...workIds];
  const a = next[index];
  const b = next[swapIndex];
  if (a === undefined || b === undefined) {
    return null;
  }
  next[index] = b;
  next[swapIndex] = a;
  return next;
}

/**
 * 拖拽重排合集内作品：将 `fromId` 放到 `toId` 的前侧（`before`）或后侧（`after`）。
 * 越界、非法或最终顺序未变化时返回 `null`，避免触发冗余保存请求。
 */
export function reorderWorkInList(
  workIds: readonly string[],
  fromId: string,
  toId: string,
  side: 'before' | 'after',
): readonly string[] | null {
  if (fromId.length === 0 || toId.length === 0 || fromId === toId) {
    return null;
  }
  const fromIdx = workIds.indexOf(fromId);
  const toIdx = workIds.indexOf(toId);
  if (fromIdx < 0 || toIdx < 0) {
    return null;
  }
  const next = workIds.filter((id) => id !== fromId);
  const targetIdx = next.indexOf(toId);
  if (targetIdx < 0) {
    return null;
  }
  const insertIdx = Math.min(
    next.length,
    Math.max(0, side === 'after' ? targetIdx + 1 : targetIdx),
  );
  next.splice(insertIdx, 0, fromId);
  if (next.length === workIds.length && next.every((id, idx) => id === workIds[idx])) {
    return null;
  }
  return next;
}

export interface PendingExpandRequest {
  readonly seq: number;
  readonly parentId: string;
}

/** 生成下一次提交后待展开父合集请求（递增 seq 确保 StrictMode 不重复触发）。 */
export function queuePendingExpand(
  previous: PendingExpandRequest | null,
  parentId: string,
): PendingExpandRequest | null {
  if (parentId === '') {
    return previous;
  }
  return { seq: (previous?.seq ?? 0) + 1, parentId };
}

/** 在切换 opSaving 结束并清空弹窗状态之前，解析本次移动需要展开的目标父合集。 */
export function resolveReparentExpandTarget(input: {
  readonly reparentModalOpen: boolean;
  readonly submittedReparentTarget: string | null;
  readonly reparentDraft: string;
}): string | null {
  if (!input.reparentModalOpen) {
    return null;
  }
  const expandTarget = input.submittedReparentTarget ?? input.reparentDraft;
  return expandTarget === '' ? null : expandTarget;
}

/** 若待展开父合集处于折叠状态，按受控回调或本地状态展开一次。 */
export function flushPendingExpand(input: {
  readonly pendingExpand: PendingExpandRequest | null;
  readonly flushedSeq: number;
  readonly collapsedIds: ReadonlySet<string>;
  readonly onToggleCollapse?: (parentId: string) => void;
  readonly onExpandLocal: (parentId: string) => void;
}): number {
  const { pendingExpand } = input;
  if (pendingExpand === null || pendingExpand.seq === input.flushedSeq) {
    return input.flushedSeq;
  }
  if (pendingExpand.parentId !== '' && input.collapsedIds.has(pendingExpand.parentId)) {
    if (input.onToggleCollapse !== undefined) {
      input.onToggleCollapse(pendingExpand.parentId);
    } else {
      input.onExpandLocal(pendingExpand.parentId);
    }
  }
  return pendingExpand.seq;
}
