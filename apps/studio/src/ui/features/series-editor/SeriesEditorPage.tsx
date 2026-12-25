/**
 * 组照编辑页的容器：取数（`getWorkContent` + `state`）→ 纯展示层（SeriesEditorView）→
 * 保存（`saveWork`，成员顺序 / 封面 / 标题 / sceneNotes / customFields 增量走 `POST /api/save`）→
 * 解散（`deleteWork`）→ 成功后通知外层。
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { BEFORE_ROUTE_CHANGE } from '../../app/router.js';
import { countGraphemes, TITLE_LIMIT } from '../../app/title.js';
import { useStudioClient } from '../../data/context.js';
import { ImageStoreContext } from '../../data/image-context.js';
import { useReadOnlyLock } from '../library/use-readonly-lock.js';
import type { AssetSummaryView, SaveAssetPatch } from '../../data/types.js';
import { SeriesEditorView } from './SeriesEditorView.js';
import type {
  DissolveState,
  SeriesAssetInfo,
  SeriesEditorViewState,
  SeriesSaveOutcome,
} from './SeriesEditorView.js';
import {
  appendMembers,
  buildPatch,
  coverFollowsFirst,
  draftFromWorkContent,
  formatSeriesRescanExifMessage,
  isDirty,
  moveMember,
  removeMember,
  setCover,
  setCustomFields,
  setSceneNote,
  setSeriesSceneNoteLocalized,
  setSeriesText,
  setSeriesTitleLocalized,
} from './series-editor-model.js';
import type { MemberMove, SeriesCustomField } from './series-editor-model.js';

export interface SeriesEditorPageProps {
  /** 作品 id（路由 `#/works/<id>` 的第二段）。 */
  readonly workId: string;
  /** 素材列表（`/api/state` 的 assets 投影），成员 id 翻标题与 EXIF 用。 */
  readonly assets: readonly SeriesAssetInfo[];
  /** 保存成功后通知外层（StudioApp 重拉 /api/state，列表标题与计数跟着变）。 */
  readonly onSaved?: () => void;
  /** 解散成功后通知外层（StudioApp 回作品列表并落焦相邻作品）。 */
  readonly onDissolved?: (workId: string) => void;
}

type ReadyState = Extract<SeriesEditorViewState, { status: 'ready' }>;

const SERIES_LEAVE_CONFIRM_TEXT: Readonly<Record<Locale, string>> = {
  'zh-CN': '这组作品还有未保存的更改，确定离开当前页面？',
  'zh-TW': '這組作品還有未儲存的變更，確定離開目前頁面？',
  en: 'This series has unsaved changes. Leave this page anyway?',
  ja: 'この組写真には未保存の変更があります。このページを離れますか？',
};

export function SeriesEditorPage(props: SeriesEditorPageProps): ReactElement {
  const uiLang = useUiLanguage();
  const client = useStudioClient();
  const imageStore = useContext(ImageStoreContext);
  const { locked: readOnly } = useReadOnlyLock(client);
  const [state, setState] = useState<SeriesEditorViewState>({ status: 'loading' });
  const [stateAssets, setStateAssets] = useState<readonly AssetSummaryView[]>([]);
  const [sourceLocale, setSourceLocale] = useState('zh-CN');
  const [locales, setLocales] = useState<readonly string[]>(['zh-CN']);
  const [activeLocale, setActiveLocale] = useState('zh-CN');
  const [rescanningExif, setRescanningExif] = useState(false);
  const [rescanExifMessage, setRescanExifMessage] = useState<string | null>(null);
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const leaveTargetRef = useRef<string | null>(null);
  const skipRouteGuardRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void client.getWorkContent(props.workId).then((result) => {
      if (!alive) {
        return;
      }
      if (!result.ok) {
        setState({
          status: 'loadFailed',
          errorKind: result.errorKind,
          ...(result.precondition?.path === undefined ? {} : { path: result.precondition.path }),
        });
        return;
      }
      const draft = draftFromWorkContent(result.value);
      if (draft === null) {
        setState({ status: 'loadFailed', errorKind: 'schema' });
        return;
      }
      setState({
        status: 'ready',
        draft,
        saved: draft,
        saving: false,
        outcome: null,
        dissolve: { phase: 'idle' },
      });
    });
    void client.state().then((result) => {
      if (!alive || !result.ok) {
        return;
      }
      setSourceLocale(result.value.project.site.sourceLocale);
      const nextLocales = result.value.project.site.locales ?? [
        result.value.project.site.sourceLocale,
      ];
      setLocales(nextLocales);
      setActiveLocale(result.value.project.site.sourceLocale);
      setStateAssets(result.value.assets ?? []);
    });
    return () => {
      alive = false;
    };
  }, [client, props.workId]);

  const patchReady = useCallback((patch: (current: ReadyState) => ReadyState): void => {
    setState((current) => (current.status === 'ready' ? patch(current) : current));
  }, []);

  const onTitleChange = useCallback(
    (title: string): void =>
      patchReady((current) => {
        const nextBase = { ...current.draft, title };
        const hasSourceLoc =
          current.draft.titleLocalized !== undefined &&
          sourceLocale in current.draft.titleLocalized;
        return {
          ...current,
          draft: hasSourceLoc ? setSeriesTitleLocalized(nextBase, sourceLocale, title) : nextBase,
        };
      }),
    [patchReady, sourceLocale],
  );

  const onTitleLocalizedChange = useCallback(
    (locale: string, value: string): void =>
      patchReady((current) => ({
        ...current,
        draft: setSeriesTitleLocalized(current.draft, locale, value),
      })),
    [patchReady],
  );

  const onMoveMember = useCallback(
    (id: string, direction: MemberMove): void =>
      patchReady((current) => ({
        ...current,
        draft: { ...current.draft, members: moveMember(current.draft.members, id, direction) },
      })),
    [patchReady],
  );

  const onReorderMembers = useCallback(
    (nextMembers: readonly string[]): void =>
      patchReady((current) => ({
        ...current,
        draft: { ...current.draft, members: [...nextMembers] },
      })),
    [patchReady],
  );

  const handleSaveAssetPatch = useCallback(
    async (targetAssetId: string, patch: SaveAssetPatch): Promise<boolean> => {
      if (readOnly) {
        return false;
      }
      const res = await client.saveAsset(targetAssetId, patch);
      if (!res.ok) {
        return false;
      }
      if ('rotation' in patch) {
        imageStore?.invalidateAsset?.(targetAssetId);
      }
      const stateRes = await client.state();
      if (stateRes.ok) {
        setStateAssets(stateRes.value.assets ?? []);
      }
      props.onSaved?.();
      return true;
    },
    [client, imageStore, props, readOnly],
  );

  const onSetCover = useCallback(
    (id: string): void =>
      patchReady((current) => ({ ...current, draft: setCover(current.draft, id) })),
    [patchReady],
  );

  const onCoverFollowsFirst = useCallback(
    (): void => patchReady((current) => ({ ...current, draft: coverFollowsFirst(current.draft) })),
    [patchReady],
  );

  const onRemoveMember = useCallback(
    (id: string): void =>
      patchReady((current) => ({ ...current, draft: removeMember(current.draft, id) })),
    [patchReady],
  );

  const onSceneNoteChange = useCallback(
    (assetId: string, note: string): void =>
      patchReady((current) => {
        if (activeLocale === sourceLocale) {
          const nextPrimary = setSceneNote(current.draft, assetId, note);
          const hasLocalized = current.draft.sceneNotesLocalized?.[assetId] !== undefined;
          return {
            ...current,
            draft: hasLocalized
              ? setSeriesSceneNoteLocalized(nextPrimary, assetId, sourceLocale, note)
              : nextPrimary,
          };
        }
        return {
          ...current,
          draft: setSeriesSceneNoteLocalized(current.draft, assetId, activeLocale, note),
        };
      }),
    [activeLocale, patchReady, sourceLocale],
  );

  const onCustomFieldsChange = useCallback(
    (fields: readonly SeriesCustomField[]): void =>
      patchReady((current) => ({ ...current, draft: setCustomFields(current.draft, fields) })),
    [patchReady],
  );

  const onTextChange = useCallback(
    (value: string): void =>
      patchReady((current) => ({
        ...current,
        draft: setSeriesText(current.draft, activeLocale, value),
      })),
    [activeLocale, patchReady],
  );

  const onBodyChange = useCallback(
    (body: string): void =>
      patchReady((current) => ({ ...current, draft: { ...current.draft, body } })),
    [patchReady],
  );

  const onWithdrawnChange = useCallback(
    (withdrawn: boolean): void =>
      patchReady((current) => ({ ...current, draft: { ...current.draft, withdrawn } })),
    [patchReady],
  );

  const onAddMembers = useCallback(
    (assetIds: readonly string[]): void =>
      patchReady((current) => ({ ...current, draft: appendMembers(current.draft, assetIds) })),
    [patchReady],
  );

  const onSave = useCallback((): void => {
    if (readOnly || state.status !== 'ready' || state.saving) {
      return;
    }
    if (
      countGraphemes(state.draft.title) > TITLE_LIMIT ||
      Object.values(state.draft.titleLocalized ?? {}).some(
        (val) => val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT,
      )
    ) {
      return; // I-03：超限不自动截断，也不提交
    }
    const { draft, saved } = state;
    patchReady((current) => ({ ...current, saving: true }));
    void client.saveWork(props.workId, buildPatch(draft, saved, sourceLocale)).then((result) => {
      if (result.ok) {
        patchReady((current) => ({
          ...current,
          saving: false,
          saved: draft,
          outcome: { kind: 'saved' } satisfies SeriesSaveOutcome,
          savedAt: clockTime(),
        }));
        props.onSaved?.();
        const target = leaveTargetRef.current;
        if (target !== null) {
          leaveTargetRef.current = null;
          setPendingHash(null);
          skipRouteGuardRef.current = true;
          window.location.hash = target;
        }
      } else {
        leaveTargetRef.current = null;
        setPendingHash(null);
        patchReady((current) => ({
          ...current,
          saving: false,
          outcome: {
            kind: 'failed',
            errorKind: result.errorKind,
            ...(result.precondition?.path === undefined ? {} : { path: result.precondition.path }),
          } satisfies SeriesSaveOutcome,
        }));
      }
    });
  }, [client, patchReady, props, readOnly, sourceLocale, state]);

  const dirty = state.status === 'ready' && isDirty(state.draft, state.saved);

  useEffect(() => {
    if (!dirty || typeof window === 'undefined') {
      return;
    }
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onBeforeRouteChange = (event: Event): void => {
      if (skipRouteGuardRef.current) {
        skipRouteGuardRef.current = false;
        return;
      }
      if (!window.confirm(pickText(SERIES_LEAVE_CONFIRM_TEXT, uiLang))) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    return () => {
      skipRouteGuardRef.current = false;
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener(BEFORE_ROUTE_CHANGE, onBeforeRouteChange);
    };
  }, [dirty, uiLang]);

  // 捕获阶段拦内部 hash 链接：导航已经写在 <a> 上，冒泡到路由前先问用户。
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const onClick = (event: MouseEvent): void => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const anchor = target.closest('a[href^="#/"]');
      if (!(anchor instanceof HTMLAnchorElement)) {
        return;
      }
      const href = anchor.getAttribute('href');
      if (href === null || href === window.location.hash) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setPendingHash(href);
    };
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  const onLeaveStay = useCallback((): void => {
    setPendingHash(null);
  }, []);
  const onLeaveDiscard = useCallback((): void => {
    const target = pendingHash;
    if (target === null) {
      return;
    }
    leaveTargetRef.current = null;
    setPendingHash(null);
    skipRouteGuardRef.current = true;
    window.location.hash = target;
  }, [pendingHash]);
  const onLeaveSave = useCallback((): void => {
    if (readOnly || pendingHash === null) {
      return;
    }
    if (
      state.status === 'ready' &&
      (countGraphemes(state.draft.title) > TITLE_LIMIT ||
        Object.values(state.draft.titleLocalized ?? {}).some(
          (val) => val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT,
        ))
    ) {
      setPendingHash(null);
      return;
    }
    leaveTargetRef.current = pendingHash;
    onSave();
  }, [onSave, pendingHash, readOnly, state]);

  const onArmDissolve = useCallback(
    (): void =>
      patchReady((current) => ({
        ...current,
        dissolve: { phase: 'armed' } satisfies DissolveState,
      })),
    [patchReady],
  );
  const onCancelDissolve = useCallback(
    (): void =>
      patchReady((current) => ({
        ...current,
        dissolve: { phase: 'idle' } satisfies DissolveState,
      })),
    [patchReady],
  );

  const onDissolve = useCallback((): void => {
    if (
      readOnly ||
      state.status !== 'ready' ||
      (state.dissolve.phase !== 'armed' && state.dissolve.phase !== 'failed')
    ) {
      return;
    }
    patchReady((current) => ({
      ...current,
      dissolve: { phase: 'running' } satisfies DissolveState,
    }));
    void client
      .deleteWork(props.workId)
      .then((result) => {
        if (result.ok) {
          props.onDissolved?.(props.workId);
          return;
        }
        patchReady((current) => ({
          ...current,
          dissolve: {
            phase: 'failed',
            errorKind: result.errorKind,
            ...(result.paths === undefined ? {} : { paths: result.paths }),
          } satisfies DissolveState,
        }));
      })
      .catch(() => {
        patchReady((current) => ({
          ...current,
          dissolve: {
            phase: 'failed',
            errorKind: 'env',
          } satisfies DissolveState,
        }));
      });
  }, [client, patchReady, props, readOnly, state]);

  const mergedAssets = useMemo((): readonly SeriesAssetInfo[] => {
    if (stateAssets.length === 0) {
      return props.assets;
    }
    const byId = new Map(stateAssets.map((asset) => [asset.id, asset]));
    return props.assets.map((asset) => ({ ...asset, ...(byId.get(asset.id) ?? {}) }));
  }, [props.assets, stateAssets]);

  return (
    <SeriesEditorView
      assets={mergedAssets}
      availableAssets={stateAssets.length > 0 ? stateAssets : props.assets}
      sourceLocale={sourceLocale}
      locales={locales}
      activeLocale={activeLocale}
      onLocaleChange={setActiveLocale}
      onRescanExif={() => {
        if (readOnly || rescanningExif) {
          return;
        }
        setRescanningExif(true);
        setRescanExifMessage(null);
        void client.rescanAssetsExif().then(async (res) => {
          setRescanningExif(false);
          if (res.ok) {
            setRescanExifMessage(
              formatSeriesRescanExifMessage(uiLang, { ok: true, updated: res.value.updated }),
            );
            const stateRes = await client.state();
            if (stateRes.ok) {
              setStateAssets(stateRes.value.assets ?? []);
            }
            props.onSaved?.();
          } else {
            setRescanExifMessage(formatSeriesRescanExifMessage(uiLang, { ok: false }));
          }
        });
      }}
      rescanningExif={rescanningExif}
      rescanExifMessage={rescanExifMessage}
      leaveOpen={pendingHash !== null}
      readOnly={readOnly}
      onAddMembers={onAddMembers}
      onArmDissolve={onArmDissolve}
      onBodyChange={onBodyChange}
      onCancelDissolve={onCancelDissolve}
      onCoverFollowsFirst={onCoverFollowsFirst}
      onCustomFieldsChange={onCustomFieldsChange}
      onDissolve={onDissolve}
      onLeaveDiscard={onLeaveDiscard}
      onLeaveSave={onLeaveSave}
      onLeaveStay={onLeaveStay}
      onMoveMember={onMoveMember}
      onRemoveMember={onRemoveMember}
      onReorderMembers={onReorderMembers}
      onSave={onSave}
      onSaveAssetPatch={handleSaveAssetPatch}
      onSceneNoteChange={onSceneNoteChange}
      onSetCover={onSetCover}
      onTextChange={onTextChange}
      onTitleChange={onTitleChange}
      onTitleLocalizedChange={onTitleLocalizedChange}
      onWithdrawnChange={onWithdrawnChange}
      state={state}
    />
  );
}

/** 保存条上的本地时刻：`HH:mm`（24 小时制，跨平台一致，不依赖 locale 输出）。 */
function clockTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}
