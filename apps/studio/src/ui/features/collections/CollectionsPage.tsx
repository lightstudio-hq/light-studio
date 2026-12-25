/**
 * 合集管理容器（1:1 原型版）：连接 StudioClient 与 CollectionsView；
 * 自动探测 `.lock` 只读保护状态，支持新建/改名/调上级/排序/删除（含子合集提升、改挂或底向上递归解绑）、
 * 作品多选加入（`assignTopic` / `saveCollection`）、未归类作品直接归类与合集内顺序微调。
 */
import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, ReactElement } from 'react';
import { CheckIcon } from '@psb/ui-kit';

import { interpolate, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { useStudioClient } from '../../data/context.js';
import type {
  AssetSummaryView,
  CollectionSummaryView,
  ErrorKind,
  WorkSummaryView,
} from '../../data/types.js';
import { u3Copy } from '../library/u3-copy.js';
import { IconCamera, IconSearch } from '../library/u3-icons.js';
import { explainStudioFailure, useReadOnlyLock } from '../library/use-readonly-lock.js';
import { useSafeAssetImageUrl } from '../library/use-safe-image.js';
import { CollectionsView } from './CollectionsView.js';
import type {
  CollectionDeleteStrategy,
  CollectionsDeleteState,
  CollectionsOutcome,
} from './CollectionsView.js';
import {
  canReparentTo,
  defaultSelectedCollectionId,
  moveWorkInList,
  removeWorkFromList,
  reparentOptions,
  swapSiblings,
  treeRows,
} from './collections-model.js';

export interface CollectionsPageProps {
  readonly collections: readonly CollectionSummaryView[];
  readonly works: readonly WorkSummaryView[];
  readonly assets?: readonly AssetSummaryView[];
  readonly locales?: readonly string[];
  readonly sourceLocale?: string;
  readonly onSaved?: () => void;
}

const UNASSIGNED_COLLECTION_ID = '__unassigned__';

interface DraftOverride {
  readonly collectionId: string;
  readonly snapshotName: string;
  readonly snapshotNameLocalizedKey: string;
  readonly snapshotParentId: string | null;
  readonly rename: string;
  readonly renameLocalized: Readonly<Record<string, string>>;
  readonly reparent: string;
}

function cleanLocalizedNames(
  map: Partial<Readonly<Record<string, string>>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (map === undefined) {
    return out;
  }
  for (const [loc, val] of Object.entries(map)) {
    if (typeof val !== 'string') {
      continue;
    }
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      out[loc] = trimmed;
    }
  }
  return out;
}

function canonicalLocalizedKey(map: Partial<Readonly<Record<string, string>>> | undefined): string {
  const cleaned = cleanLocalizedNames(map);
  return JSON.stringify(
    Object.keys(cleaned)
      .sort()
      .map((k) => [k, cleaned[k]]),
  );
}

function collectDeletePostOrder(
  collections: readonly CollectionSummaryView[],
  rootId: string,
): readonly string[] {
  const byParent = new Map<string, CollectionSummaryView[]>();
  for (const col of collections) {
    if (col.parentId === null) {
      continue;
    }
    const list = byParent.get(col.parentId);
    if (list === undefined) {
      byParent.set(col.parentId, [col]);
    } else {
      list.push(col);
    }
  }
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) {
      return;
    }
    seen.add(id);
    for (const child of byParent.get(id) ?? []) {
      visit(child.id);
    }
    order.push(id);
  };
  visit(rootId);
  return order;
}

export function CollectionsPage(props: CollectionsPageProps): ReactElement {
  const client = useStudioClient();
  const { collections, works, onSaved } = props;
  const { locked: readOnly } = useReadOnlyLock(client);
  const [loadedLocales, setLoadedLocales] = useState<readonly string[]>(['zh-CN']);
  const [loadedSourceLocale, setLoadedSourceLocale] = useState<string>('zh-CN');

  useEffect(() => {
    if (props.locales !== undefined && props.sourceLocale !== undefined) {
      return;
    }
    let alive = true;
    void client.state().then((res) => {
      if (!alive || !res.ok) {
        return;
      }
      const nextSource = res.value.project.site.sourceLocale;
      const nextLocales = res.value.project.site.locales ?? [nextSource];
      setLoadedSourceLocale(nextSource);
      setLoadedLocales(nextLocales);
    });
    return () => {
      alive = false;
    };
  }, [client, props.locales, props.sourceLocale]);

  const sourceLocale = props.sourceLocale ?? loadedSourceLocale;
  const locales = props.locales ?? loadedLocales;

  const [selectedId, setSelectedId] = useState<string | null>(() =>
    defaultSelectedCollectionId(collections),
  );
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
  const [createName, setCreateName] = useState('');
  const [createParentId, setCreateParentId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<ErrorKind | null>(null);

  const [draftOverride, setDraftOverride] = useState<DraftOverride | null>(null);
  const [opSaving, setOpSaving] = useState(false);
  const [outcome, setOutcome] = useState<CollectionsOutcome>(null);
  const [deleteState, setDeleteState] = useState<
    Readonly<{ collectionId: string; value: CollectionsDeleteState }>
  >({ collectionId: '', value: { phase: 'idle' } });

  const rows = useMemo(() => treeRows(collections), [collections]);
  const effectiveSelectedId = useMemo(() => {
    if (selectedId === UNASSIGNED_COLLECTION_ID) {
      return UNASSIGNED_COLLECTION_ID;
    }
    if (selectedId !== null && collections.some((c) => c.id === selectedId)) {
      return selectedId;
    }
    return (
      defaultSelectedCollectionId(collections) ??
      (works.length > 0 ? UNASSIGNED_COLLECTION_ID : null)
    );
  }, [collections, selectedId, works.length]);

  const selected = useMemo(
    () =>
      effectiveSelectedId === UNASSIGNED_COLLECTION_ID
        ? null
        : (collections.find((c) => c.id === effectiveSelectedId) ?? null),
    [collections, effectiveSelectedId],
  );

  const selectedNameLocalizedKey = useMemo(
    () => canonicalLocalizedKey(selected?.nameLocalized),
    [selected?.nameLocalized],
  );

  const draftMatchesSelected =
    selected !== null &&
    draftOverride !== null &&
    draftOverride.collectionId === selected.id &&
    draftOverride.snapshotName === selected.name &&
    draftOverride.snapshotNameLocalizedKey === selectedNameLocalizedKey &&
    draftOverride.snapshotParentId === selected.parentId;

  const renameDraft =
    selected === null ? '' : draftMatchesSelected ? draftOverride.rename : selected.name;
  const renameLocalizedDraft: Partial<Readonly<Record<string, string>>> =
    selected === null
      ? {}
      : draftMatchesSelected
        ? draftOverride.renameLocalized
        : (selected.nameLocalized ?? {});
  const reparentDraft =
    selected === null
      ? ''
      : draftMatchesSelected
        ? draftOverride.reparent
        : (selected.parentId ?? '');

  const currentDeleteState: CollectionsDeleteState =
    selected !== null && deleteState.collectionId === selected.id
      ? deleteState.value
      : { phase: 'idle' };

  const handleCreateNameChange = (value: string): void => {
    setCreateName(value);
    if (createError !== null) {
      setCreateError(null);
    }
  };

  const setRenameDraftValue = (value: string): void => {
    if (selected === null) {
      return;
    }
    const nextLocalized =
      sourceLocale in renameLocalizedDraft
        ? { ...cleanLocalizedNames(renameLocalizedDraft), [sourceLocale]: value }
        : cleanLocalizedNames(renameLocalizedDraft);
    setDraftOverride({
      collectionId: selected.id,
      snapshotName: selected.name,
      snapshotNameLocalizedKey: selectedNameLocalizedKey,
      snapshotParentId: selected.parentId,
      rename: value,
      renameLocalized: nextLocalized,
      reparent: reparentDraft,
    });
  };

  const setRenameLocalizedDraftValue = (locale: string, value: string): void => {
    if (selected === null) {
      return;
    }
    const nextLocalized: Record<string, string> = {
      ...cleanLocalizedNames(renameLocalizedDraft),
    };
    if (value.length === 0) {
      delete nextLocalized[locale];
    } else {
      nextLocalized[locale] = value;
    }
    setDraftOverride({
      collectionId: selected.id,
      snapshotName: selected.name,
      snapshotNameLocalizedKey: selectedNameLocalizedKey,
      snapshotParentId: selected.parentId,
      rename: locale === sourceLocale ? value : renameDraft,
      renameLocalized: nextLocalized,
      reparent: reparentDraft,
    });
  };

  const setReparentDraftValue = (value: string): void => {
    if (selected === null) {
      return;
    }
    setDraftOverride({
      collectionId: selected.id,
      snapshotName: selected.name,
      snapshotNameLocalizedKey: selectedNameLocalizedKey,
      snapshotParentId: selected.parentId,
      rename: renameDraft,
      renameLocalized: cleanLocalizedNames(renameLocalizedDraft),
      reparent: value,
    });
  };

  const createParentOptions = useMemo(
    () => rows.map((row) => ({ id: row.collection.id, name: row.collection.name })),
    [rows],
  );

  const selectedReparentOptions = useMemo(
    () => (selected === null ? [] : reparentOptions(collections, selected.id)),
    [collections, selected],
  );

  const selectedView = useMemo(() => {
    if (selected === null) {
      return null;
    }
    const parent =
      selected.parentId === null
        ? null
        : (collections.find((c) => c.id === selected.parentId) ?? null);
    return {
      id: selected.id,
      name: selected.name,
      ...(selected.nameLocalized === undefined
        ? {}
        : { nameLocalized: cleanLocalizedNames(selected.nameLocalized) }),
      parentId: selected.parentId,
      parentName: parent?.name ?? null,
      workIds: selected.workIds,
    };
  }, [collections, selected]);

  const handleSelect = (id: string): void => {
    setSelectedId(id);
    setOutcome(null);
    setDeleteState({ collectionId: id, value: { phase: 'idle' } });
  };

  const handleCreate = (): void => {
    if (readOnly) {
      return;
    }
    const name = createName.trim();
    if (name.length === 0 || creating) {
      return;
    }
    setCreating(true);
    setCreateError(null);
    const parentId = createParentId === '' ? null : createParentId;
    void client.createCollection({ name, parentId }).then((result) => {
      setCreating(false);
      if (!result.ok) {
        setCreateError(result.errorKind);
        return;
      }
      setCreateName('');
      setSelectedId(result.value.id);
      setFocusRequest(result.value.id);
      setOutcome(null);
      onSaved?.();
    });
  };

  const handleRename = (): void => {
    if (readOnly || selected === null) {
      return;
    }
    const name = renameDraft.trim();
    const cleanedLocalized = cleanLocalizedNames(renameLocalizedDraft);
    const prevLocalizedKey = canonicalLocalizedKey(selected.nameLocalized);
    const nextLocalizedKey = canonicalLocalizedKey(cleanedLocalized);
    const nameChanged = name !== selected.name;
    const localizedChanged = nextLocalizedKey !== prevLocalizedKey;
    if (name.length === 0 || (!nameChanged && !localizedChanged) || opSaving) {
      return;
    }
    const patch: Record<string, unknown> = { name };
    if (localizedChanged) {
      if (Object.keys(cleanedLocalized).length === 0) {
        patch['nameLocalized'] = null;
      } else {
        cleanedLocalized[sourceLocale] = name;
        patch['nameLocalized'] = cleanedLocalized;
      }
    }
    setOpSaving(true);
    setOutcome(null);
    void client.saveCollection(selected.id, patch).then((result) => {
      setOpSaving(false);
      if (!result.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: result.errorKind,
          detail: explainStudioFailure(result),
        });
        return;
      }
      setDraftOverride(null);
      setOutcome({ kind: 'saved' });
      onSaved?.();
    });
  };

  const handleReparent = (): void => {
    if (readOnly || selected === null) {
      return;
    }
    const nextParentId = reparentDraft === '' ? null : reparentDraft;
    if (nextParentId === selected.parentId || opSaving) {
      return;
    }
    if (!canReparentTo(collections, selected.id, nextParentId)) {
      setOutcome({ kind: 'failed', errorKind: 'precondition' });
      return;
    }
    setOpSaving(true);
    setOutcome(null);
    void client.saveCollection(selected.id, { parentId: nextParentId }).then((result) => {
      setOpSaving(false);
      if (!result.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: result.errorKind,
          detail: explainStudioFailure(result),
        });
        return;
      }
      setDraftOverride(null);
      setOutcome({ kind: 'saved' });
      onSaved?.();
    });
  };

  const handleMove = (id: string, direction: 'up' | 'down'): void => {
    if (readOnly || opSaving) {
      return;
    }
    const pair = swapSiblings(collections, id, direction);
    const first = pair[0];
    const second = pair[1];
    if (first === undefined || second === undefined) {
      return;
    }
    setOpSaving(true);
    setOutcome(null);
    void (async () => {
      const firstResult = await client.saveCollection(first.id, { order: first.order });
      if (!firstResult.ok) {
        setOpSaving(false);
        setOutcome({
          kind: 'failed',
          errorKind: firstResult.errorKind,
          detail: explainStudioFailure(firstResult),
        });
        return;
      }
      const secondResult = await client.saveCollection(second.id, { order: second.order });
      setOpSaving(false);
      if (!secondResult.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: secondResult.errorKind,
          detail: explainStudioFailure(secondResult),
        });
        onSaved?.();
        return;
      }
      setOutcome({ kind: 'saved' });
      onSaved?.();
    })();
  };

  const handleRemoveWork = (workId: string): void => {
    if (readOnly || selected === null || opSaving) {
      return;
    }
    const nextWorkIds = removeWorkFromList(selected.workIds, workId);
    setOpSaving(true);
    setOutcome(null);
    void client.saveCollection(selected.id, { workIds: nextWorkIds }).then((result) => {
      setOpSaving(false);
      if (!result.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: result.errorKind,
          detail: explainStudioFailure(result),
        });
        return;
      }
      setOutcome({ kind: 'saved' });
      onSaved?.();
    });
  };

  const handleMoveWork = (workId: string, direction: 'left' | 'right'): void => {
    if (readOnly || selected === null || opSaving) {
      return;
    }
    const nextWorkIds = moveWorkInList(selected.workIds, workId, direction);
    if (nextWorkIds === null) {
      return;
    }
    setOpSaving(true);
    setOutcome(null);
    void client.saveCollection(selected.id, { workIds: nextWorkIds }).then((result) => {
      setOpSaving(false);
      if (!result.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: result.errorKind,
          detail: explainStudioFailure(result),
        });
        return;
      }
      setOutcome({ kind: 'saved' });
      onSaved?.();
    });
  };

  const handleUpdateCollectionWorks = async (
    collectionId: string,
    nextWorkIds: readonly string[],
  ): Promise<boolean> => {
    if (readOnly || opSaving) {
      return false;
    }
    const target = collections.find((c) => c.id === collectionId);
    if (target === undefined) {
      return false;
    }
    const currentSet = new Set(target.workIds);
    const nextSet = new Set(nextWorkIds);
    const added = nextWorkIds.filter((id) => !currentSet.has(id));
    const removedAny = target.workIds.some((id) => !nextSet.has(id));
    const reordered =
      !removedAny &&
      target.workIds.length === nextWorkIds.length - added.length &&
      target.workIds.some((id, idx) => nextWorkIds[idx] !== id);

    setOpSaving(true);
    setOutcome(null);

    // 仅新增且保持原有顺序时直接走 assignTopic，确保站点地址映射同步补齐
    if (added.length > 0 && !removedAny && !reordered) {
      const assignRes = await client.assignTopic({
        collectionId,
        mode: 'works',
        ids: added,
      });
      setOpSaving(false);
      if (!assignRes.ok) {
        setOutcome({
          kind: 'failed',
          errorKind: assignRes.errorKind,
          detail: explainStudioFailure(assignRes),
        });
        return false;
      }
      setOutcome({ kind: 'saved' });
      onSaved?.();
      return true;
    }

    if (added.length > 0) {
      const assignRes = await client.assignTopic({
        collectionId,
        mode: 'works',
        ids: added,
      });
      if (!assignRes.ok) {
        setOpSaving(false);
        setOutcome({
          kind: 'failed',
          errorKind: assignRes.errorKind,
          detail: explainStudioFailure(assignRes),
        });
        return false;
      }
    }

    const saveRes = await client.saveCollection(collectionId, { workIds: nextWorkIds });
    setOpSaving(false);
    if (!saveRes.ok) {
      setOutcome({
        kind: 'failed',
        errorKind: saveRes.errorKind,
        detail: explainStudioFailure(saveRes),
      });
      if (added.length > 0) {
        onSaved?.();
      }
      return false;
    }
    setOutcome({ kind: 'saved' });
    onSaved?.();
    return true;
  };

  const handleQuickAssignWork = async (workId: string, collectionId: string): Promise<boolean> => {
    if (readOnly || opSaving) {
      return false;
    }
    setOpSaving(true);
    setOutcome(null);
    const result = await client.assignTopic({
      collectionId,
      mode: 'works',
      ids: [workId],
    });
    setOpSaving(false);
    if (!result.ok) {
      setOutcome({
        kind: 'failed',
        errorKind: result.errorKind,
        detail: explainStudioFailure(result),
      });
      return false;
    }
    setOutcome({ kind: 'saved' });
    onSaved?.();
    return true;
  };

  const executeDeleteWithStrategy = async (strategy: CollectionDeleteStrategy): Promise<void> => {
    if (readOnly || selected === null || currentDeleteState.phase === 'running') {
      return;
    }
    const targetId = selected.id;
    const siblingOrder = rows.map((row) => row.collection.id);
    const currentIndex = siblingOrder.indexOf(targetId);
    const removedSet =
      strategy.kind === 'recursive'
        ? new Set(collectDeletePostOrder(collections, targetId))
        : new Set([targetId]);
    const remainingOrder = siblingOrder.filter((id) => !removedSet.has(id));
    const nextId =
      siblingOrder.slice(currentIndex + 1).find((id) => !removedSet.has(id)) ??
      remainingOrder[remainingOrder.length - 1] ??
      (works.length > 0 ? UNASSIGNED_COLLECTION_ID : null);

    setDeleteState({ collectionId: targetId, value: { phase: 'running' } });

    // 删除前先检查页面引用（BUG-061）：避免先改了子合集父级或删掉部分子合集后，父合集却因被页面引用而失败留下半残状态。
    const stateRes = await client.state().catch(() => null);
    if (stateRes !== null && stateRes.ok && (stateRes.value.pages?.length ?? 0) > 0) {
      const referencedPaths: string[] = [];
      const hasCollectionRef = (value: unknown, ids: ReadonlySet<string>): boolean => {
        if (typeof value !== 'object' || value === null) return false;
        if (Array.isArray(value)) return value.some((item) => hasCollectionRef(item, ids));
        const rec = value as Record<string, unknown>;
        if (typeof rec['collectionId'] === 'string' && ids.has(rec['collectionId'])) {
          return true;
        }
        return Object.values(rec).some((child) => hasCollectionRef(child, ids));
      };
      for (const page of stateRes.value.pages ?? []) {
        const contentRes = await client.getPageContent(page.id).catch(() => null);
        if (
          contentRes !== null &&
          contentRes.ok &&
          hasCollectionRef(contentRes.value.frontmatter, removedSet)
        ) {
          referencedPaths.push(`content/pages/${page.id}.md`);
        }
      }
      if (referencedPaths.length > 0) {
        setDeleteState({
          collectionId: targetId,
          value: { phase: 'failed', errorKind: 'precondition', paths: referencedPaths },
        });
        return;
      }
    }

    const directChildren = collections.filter((c) => c.parentId === targetId);
    let mutatedAny = false;

    if (strategy.kind === 'promote' || strategy.kind === 'reparent') {
      const nextParentId = strategy.kind === 'reparent' ? strategy.targetParentId : null;
      if (nextParentId !== null && !canReparentTo(collections, targetId, nextParentId)) {
        setDeleteState({
          collectionId: targetId,
          value: { phase: 'failed', errorKind: 'precondition' },
        });
        return;
      }
      for (const child of directChildren) {
        const res = await client.saveCollection(child.id, { parentId: nextParentId });
        if (!res.ok) {
          if (mutatedAny) {
            onSaved?.();
          }
          setDeleteState({
            collectionId: targetId,
            value: { phase: 'failed', errorKind: res.errorKind },
          });
          return;
        }
        mutatedAny = true;
      }
    }

    if (strategy.kind === 'recursive') {
      const postOrder = collectDeletePostOrder(collections, targetId);
      for (const id of postOrder) {
        const res = await client.deleteCollection(id);
        if (!res.ok) {
          if (mutatedAny) {
            onSaved?.();
          }
          setDeleteState({
            collectionId: targetId,
            value: {
              phase: 'failed',
              errorKind: res.errorKind,
              ...(res.children === undefined ? {} : { children: res.children }),
              ...(res.paths === undefined ? {} : { paths: res.paths }),
            },
          });
          return;
        }
        mutatedAny = true;
      }
      setDeleteState({ collectionId: nextId ?? '', value: { phase: 'idle' } });
      setSelectedId(nextId ?? null);
      setFocusRequest(
        nextId === UNASSIGNED_COLLECTION_ID || nextId === null ? 'create-anchor' : nextId,
      );
      setOutcome(null);
      onSaved?.();
      return;
    }

    const result = await client.deleteCollection(targetId);
    if (result.ok) {
      setDeleteState({ collectionId: nextId ?? '', value: { phase: 'idle' } });
      setSelectedId(nextId ?? null);
      setFocusRequest(
        nextId === UNASSIGNED_COLLECTION_ID || nextId === null ? 'create-anchor' : nextId,
      );
      setOutcome(null);
      onSaved?.();
      return;
    }
    if (mutatedAny) {
      onSaved?.();
    }
    setDeleteState({
      collectionId: targetId,
      value: {
        phase: 'failed',
        errorKind: result.errorKind,
        ...(result.children === undefined ? {} : { children: result.children }),
        ...(result.paths === undefined ? {} : { paths: result.paths }),
      },
    });
  };

  return (
    <CollectionsView
      createError={createError}
      createName={createName}
      createParentId={createParentId}
      createParentOptions={createParentOptions}
      creating={creating}
      deleteState={currentDeleteState}
      focusRequest={focusRequest}
      onArmDelete={() => {
        if (!readOnly && selected !== null) {
          setDeleteState({ collectionId: selected.id, value: { phase: 'armed' } });
        }
      }}
      onCancelDelete={() => {
        if (selected !== null) {
          setDeleteState({ collectionId: selected.id, value: { phase: 'idle' } });
        }
      }}
      onClearOutcome={() => setOutcome(null)}
      onCreate={handleCreate}
      onCreateNameChange={handleCreateNameChange}
      onCreateParentChange={setCreateParentId}
      onDelete={() => {
        void executeDeleteWithStrategy({ kind: 'direct' });
      }}
      onDeleteWithStrategy={(strategy) => {
        void executeDeleteWithStrategy(strategy);
      }}
      onFocused={() => setFocusRequest(null)}
      onMove={handleMove}
      onMoveWork={handleMoveWork}
      onQuickAssignWork={handleQuickAssignWork}
      onRemoveWork={handleRemoveWork}
      onRename={handleRename}
      onRenameDraftChange={setRenameDraftValue}
      onReparent={handleReparent}
      onReparentDraftChange={setReparentDraftValue}
      onSelect={handleSelect}
      onUpdateCollectionWorks={handleUpdateCollectionWorks}
      opSaving={opSaving}
      outcome={outcome}
      readOnly={readOnly}
      locales={locales}
      sourceLocale={sourceLocale}
      renameDraft={renameDraft}
      renameLocalizedDraft={cleanLocalizedNames(renameLocalizedDraft)}
      onRenameLocalizedDraftChange={setRenameLocalizedDraftValue}
      reparentDraft={reparentDraft}
      reparentOptions={selectedReparentOptions}
      rows={rows}
      selected={selectedView}
      selectedId={effectiveSelectedId}
      workSummaries={works}
      works={works.map((work) => ({ id: work.id, title: work.title }))}
    />
  );
}

type TopicMode = 'works' | 'single' | 'series';

export interface TopicAssignmentPanelProps {
  readonly collectionId: string;
  readonly assignedWorkIds: readonly string[];
  readonly works: readonly WorkSummaryView[];
  readonly assets: readonly AssetSummaryView[];
  readonly onSaved?: (() => void) | undefined;
  readonly readOnly?: boolean;
}

interface TopicPanelText {
  readonly addedStatus: string;
  readonly emptyTitle: string;
  readonly assignedBadge: string;
}

const TOPIC_PANEL_TEXT: Readonly<Record<Locale, TopicPanelText>> = {
  'zh-CN': {
    addedStatus: '已加入当前合集。',
    emptyTitle: '暂无可挑选的内容',
    assignedBadge: '已归类',
  },
  'zh-TW': {
    addedStatus: '已加入目前合集。',
    emptyTitle: '暫無可挑選的內容',
    assignedBadge: '已歸類',
  },
  en: {
    addedStatus: 'Added to collection.',
    emptyTitle: 'Nothing to pick yet',
    assignedBadge: 'Assigned',
  },
  ja: {
    addedStatus: '現在のコレクションに追加しました。',
    emptyTitle: '選択できる項目がありません',
    assignedBadge: '追加済み',
  },
};

export function TopicAssignmentPanel(props: TopicAssignmentPanelProps): ReactElement {
  const client = useStudioClient();
  const lang = useUiLanguage();
  const copy = u3Copy(lang);
  const panelText = pickText(TOPIC_PANEL_TEXT, lang);
  const readOnly = props.readOnly === true;

  const [mode, setMode] = useState<TopicMode>('works');
  const [query, setQuery] = useState('');
  const stateKey = `${props.collectionId}:${mode}`;
  const [panelState, setPanelState] = useState<
    Readonly<{
      key: string;
      selectedIds: readonly string[];
      statusMsg: string | null;
      errorMsg: string | null;
    }>
  >({ key: stateKey, selectedIds: [], statusMsg: null, errorMsg: null });
  const [saving, setSaving] = useState(false);

  const selectedIds = panelState.key === stateKey ? panelState.selectedIds : [];
  const statusMsg = panelState.key === stateKey ? panelState.statusMsg : null;
  const errorMsg = panelState.key === stateKey ? panelState.errorMsg : null;

  const assignedSet = useMemo(() => new Set(props.assignedWorkIds), [props.assignedWorkIds]);
  const usedAssetIds = useMemo(
    () =>
      new Set(
        props.works
          .map((work) => work.coverAssetId)
          .filter((id): id is string => typeof id === 'string'),
      ),
    [props.works],
  );

  const normalizedQuery = query.trim().toLowerCase();

  const candidateCards = useMemo(() => {
    if (mode === 'works') {
      return props.works
        .filter(
          (work) =>
            normalizedQuery.length === 0 || work.title.toLowerCase().includes(normalizedQuery),
        )
        .map((work) => ({
          id: work.id,
          assetId: work.coverAssetId,
          title: work.title.trim().length > 0 ? work.title : copy.common.untitledWork,
          kindLabel: work.kind === 'series' ? copy.media.kindSeries : copy.media.kindSingle,
          assigned: assignedSet.has(work.id),
        }));
    }
    const baseAssets =
      mode === 'single'
        ? props.assets.filter((asset) => !usedAssetIds.has(asset.id))
        : props.assets;
    return baseAssets
      .filter(
        (asset) =>
          normalizedQuery.length === 0 || asset.title.toLowerCase().includes(normalizedQuery),
      )
      .map((asset) => ({
        id: asset.id,
        assetId: asset.id,
        title: asset.title.trim().length > 0 ? asset.title : copy.common.untitledPhoto,
        kindLabel: `${asset.width}×${asset.height}`,
        assigned: false,
      }));
  }, [
    mode,
    props.works,
    props.assets,
    normalizedQuery,
    assignedSet,
    usedAssetIds,
    copy.common.untitledPhoto,
    copy.common.untitledWork,
    copy.media.kindSeries,
    copy.media.kindSingle,
  ]);

  const toggleSelect = (id: string): void => {
    if (readOnly) {
      return;
    }
    const nextIds = selectedIds.includes(id)
      ? selectedIds.filter((item) => item !== id)
      : [...selectedIds, id];
    setPanelState({ key: stateKey, selectedIds: nextIds, statusMsg: null, errorMsg: null });
  };

  const handleAssign = (): void => {
    if (readOnly || selectedIds.length === 0 || saving) {
      return;
    }
    setSaving(true);
    setPanelState({ key: stateKey, selectedIds, statusMsg: null, errorMsg: null });
    void client
      .assignTopic({
        collectionId: props.collectionId,
        mode,
        ids: selectedIds,
      })
      .then((result) => {
        setSaving(false);
        if (!result.ok) {
          setPanelState({
            key: stateKey,
            selectedIds,
            statusMsg: null,
            errorMsg: explainStudioFailure(result),
          });
          return;
        }
        setPanelState({
          key: stateKey,
          selectedIds: [],
          statusMsg: panelText.addedStatus,
          errorMsg: null,
        });
        props.onSaved?.();
      });
  };

  return (
    <div className="col-topic-panel">
      <div className="picker-source-tabs" role="tablist">
        {(
          [
            { key: 'works', label: copy.collections.pickerTabWorks },
            { key: 'single', label: copy.collections.pickerTabSingles },
            { key: 'series', label: copy.collections.pickerTabSeries },
          ] as const
        ).map((tab) => (
          <button
            aria-selected={mode === tab.key}
            className="picker-source-tab"
            key={tab.key}
            onClick={() => setMode(tab.key)}
            role="tab"
            type="button"
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="picker-toolbar">
        <div className="col-topic-search-wrap">
          <IconSearch size={14} />
          <input
            aria-label={copy.collections.pickerSearchPlaceholder}
            className="field-input"
            onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
            placeholder={copy.collections.pickerSearchPlaceholder}
            value={query}
          />
        </div>
      </div>

      {candidateCards.length === 0 ? (
        <div className="col-empty-box empty-state">
          <strong>{panelText.emptyTitle}</strong>
          <span>{copy.collections.pickerEmpty}</span>
        </div>
      ) : (
        <div className="picker-grid picker-grid-works" data-psb="collection-assignment-grid">
          {candidateCards.map((card) => {
            const checked = selectedIds.includes(card.id);
            return (
              <button
                aria-pressed={checked}
                className="picker-work-card"
                data-assigned={card.assigned ? 'true' : 'false'}
                data-psb="collection-assignment-card"
                data-selected={checked ? 'true' : 'false'}
                disabled={readOnly || card.assigned}
                key={card.id}
                onClick={() => toggleSelect(card.id)}
                type="button"
              >
                <div className="picker-work-stage">
                  <TopicCardThumb assetId={card.assetId} title={card.title} />
                  <span aria-hidden="true" className="picker-work-check">
                    {checked ? <CheckIcon size={12} /> : null}
                  </span>
                  <span className="picker-work-kind">{card.kindLabel}</span>
                </div>
                <div className="picker-work-foot">
                  <span className="picker-work-name">{card.title}</span>
                  {card.assigned ? (
                    <span className="picker-work-cols" data-psb="collection-assigned-badge">
                      {panelText.assignedBadge}
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {statusMsg !== null ? (
        <p className="col-topic-status" role="status">
          {statusMsg}
        </p>
      ) : null}
      {errorMsg !== null ? (
        <p className="col-modal-error" role="alert">
          {errorMsg}
        </p>
      ) : null}

      <div className="picker-foot">
        <span className="picker-sel-count num">
          {interpolate(copy.collections.pickerSelectedCount, { count: selectedIds.length })}
        </span>
        <button
          className="btn btn-primary"
          data-psb="collection-assign-submit"
          disabled={readOnly || selectedIds.length === 0 || saving}
          onClick={handleAssign}
          type="button"
        >
          {saving
            ? copy.common.saving
            : `${copy.collections.pickerConfirm} (${selectedIds.length})`}
        </button>
      </div>
    </div>
  );
}

function TopicCardThumb(props: {
  readonly assetId: string | null;
  readonly title: string;
}): ReactElement {
  const url = useSafeAssetImageUrl(props.assetId, 480);
  if (url === null) {
    return (
      <span aria-hidden="true" className="col-picker-stage-placeholder">
        <IconCamera size={18} />
      </span>
    );
  }
  return <img alt={props.title} loading="lazy" src={url} />;
}
