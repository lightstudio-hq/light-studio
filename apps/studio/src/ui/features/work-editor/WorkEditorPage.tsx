/**
 * 作品编辑页的容器：取数（`getWorkContent` + `library` + `state`）→ 组装媒体列 →
 * 纯展示层（WorkEditorView）→ 保存（`saveWork`，含 title / body / text / customFields）→
 * 成功后通知外层刷新全局状态。
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { pickLocalizedText } from '@psb/i18n';

import {
  interpolate,
  pickText,
  useUiLanguage,
  type Locale,
  type StudioLang,
} from '../../app/messages.js';
import { BEFORE_ROUTE_CHANGE } from '../../app/router.js';
import { useStudioClient } from '../../data/context.js';
import { ImageStoreContext } from '../../data/image-context.js';
import { useReadOnlyLock } from '../library/use-readonly-lock.js';
import type {
  AssetSummaryView,
  AssetUsageView,
  Localized,
  SaveAssetPatch,
  WorkSummaryView,
} from '../../data/types.js';
import { countGraphemes, TITLE_LIMIT } from '../../app/title.js';
import { WorkEditorView } from './WorkEditorView.js';
import type {
  CustomFieldItem,
  WorkEditorMedia,
  WorkEditorPhoto,
  WorkEditorStripItem,
  WorkEditorUsageRef,
  WorkEditorViewState,
} from './WorkEditorView.js';

export interface WorkEditorPageProps {
  /** 作品 id（路由 `#/works/<id>` 的第二段）。 */
  readonly workId: string;
  /** `/api/state` 的素材投影：媒体台 / 照片信息用。 */
  readonly assets?: readonly AssetSummaryView[];
  /** `/api/state` 的作品投影：缩略图条与所属组照标题用。 */
  readonly works?: readonly WorkSummaryView[];
  /** 界面语言；缺省取启动时定的界面语言（`?lang=en` 时为 en，见 ADR-0024）。 */
  readonly lang?: StudioLang;
  /** 站点主语言（可选；传入时首帧即可确定，无需等 /api/state）。 */
  readonly sourceLocale?: string;
  /** 站点启用语言列表（可选）。 */
  readonly locales?: readonly string[];
  /** 保存成功后通知外层（StudioApp 重拉 /api/state，列表标题跟着变）。 */
  readonly onSaved?: () => void;
}

function readTitle(frontMatter: Readonly<Record<string, unknown>>): string {
  const title = frontMatter['title'];
  return typeof title === 'string' ? title : '';
}

function readAssetId(frontMatter: Readonly<Record<string, unknown>>): string | null {
  const assetId = frontMatter['assetId'];
  return typeof assetId === 'string' ? assetId : null;
}

function readLocalizedField(
  frontMatter: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, string> {
  const raw = frontMatter[key];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const [loc, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === 'string') {
      map[loc] = val;
    }
  }
  return map;
}

function readLocalizedMap(frontMatter: Readonly<Record<string, unknown>>): Record<string, string> {
  return readLocalizedField(frontMatter, 'text');
}

function cleanLocalizedRecord(map: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [loc, val] of Object.entries(map)) {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      out[loc] = trimmed;
    }
  }
  return out;
}

function localizedRecordsEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const ca = cleanLocalizedRecord(a);
  const cb = cleanLocalizedRecord(b);
  const keysA = Object.keys(ca);
  const keysB = Object.keys(cb);
  if (keysA.length !== keysB.length) {
    return false;
  }
  return keysA.every((key) => ca[key] === cb[key]);
}

function readCustomFields(frontMatter: Readonly<Record<string, unknown>>): CustomFieldItem[] {
  const raw = frontMatter['customFields'];
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: CustomFieldItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    result.push({
      key: typeof record['key'] === 'string' ? record['key'] : '',
      label: typeof record['label'] === 'string' ? record['label'] : '',
      value: typeof record['value'] === 'string' ? record['value'] : '',
    });
  }
  return result;
}

function pickSourceText(map: Readonly<Record<string, string>>, locale: string): string {
  return pickLocalizedText(map, locale, { allowEmpty: true });
}

function customFieldsEqual(a: readonly CustomFieldItem[], b: readonly CustomFieldItem[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (item, idx) =>
      item.key === b[idx]?.key && item.label === b[idx]?.label && item.value === b[idx]?.value,
  );
}

type ReadyState = Extract<WorkEditorViewState, { status: 'ready' }>;

interface LibraryIndex {
  readonly usageByAssetId: Readonly<Record<string, AssetUsageView>>;
  readonly assetBySingleWorkId: Readonly<Record<string, string>>;
}

const EMPTY_INDEX: LibraryIndex = { usageByAssetId: {}, assetBySingleWorkId: {} };

const RESCAN_EXIF_TEXT: Readonly<
  Record<Locale, { readonly updated: string; readonly failed: string }>
> = {
  'zh-CN': {
    updated: '已刷新拍摄参数（更新 {count} 项）',
    failed: '刷新拍摄参数失败，请稍后再试',
  },
  'zh-TW': {
    updated: '已重新整理拍攝參數（更新 {count} 項）',
    failed: '重新整理拍攝參數失敗，請稍後再試',
  },
  en: {
    updated: 'Refreshed EXIF metadata ({count} updated)',
    failed: 'Failed to refresh EXIF metadata; please try again later',
  },
  ja: {
    updated: '撮影情報を更新しました（{count} 件更新）',
    failed: '撮影情報の更新に失敗しました。しばらくしてから再試行してください',
  },
};

const LEAVE_CONFIRM_TEXT: Readonly<Record<Locale, string>> = {
  'zh-CN': '这件作品还有未保存的更改，确定离开当前页面？',
  'zh-TW': '這件作品還有未儲存的變更，確定離開目前頁面？',
  en: 'This work has unsaved changes. Leave this page anyway?',
  ja: 'この作品には未保存の変更があります。このページを離れますか？',
};

export function WorkEditorPage(props: WorkEditorPageProps): ReactElement {
  const activeUiLang = useUiLanguage();
  const lang = props.lang ?? activeUiLang;
  const client = useStudioClient();
  const imageStore = useContext(ImageStoreContext);
  const { locked: readOnly } = useReadOnlyLock(client);
  const [state, setState] = useState<WorkEditorViewState>({ status: 'loading' });
  const [assetId, setAssetId] = useState<string | null>(null);
  const initialSourceLocale =
    props.sourceLocale !== undefined && props.sourceLocale.trim().length > 0
      ? props.sourceLocale
      : 'zh-CN';
  const initialLocales =
    props.locales !== undefined && props.locales.length > 0 ? props.locales : [initialSourceLocale];
  const [sourceLocale, setSourceLocale] = useState(initialSourceLocale);
  const [locales, setLocales] = useState<readonly string[]>(initialLocales);
  const [activeLocale, setActiveLocale] = useState(initialSourceLocale);
  const [rescanningExif, setRescanningExif] = useState(false);
  const [rescanExifStatus, setRescanExifStatus] = useState<
    { readonly ok: true; readonly updated: number } | { readonly ok: false } | null
  >(null);
  const [pendingAssetId, setPendingAssetId] = useState<string | null>(null);
  const [titleLocalizedMap, setTitleLocalizedMap] = useState<Readonly<Record<string, string>>>({});
  const [draftTitleLocalizedMap, setDraftTitleLocalizedMap] = useState<Record<string, string>>({});
  const [textMap, setTextMap] = useState<Readonly<Record<string, string>>>({});
  const [draftTextMap, setDraftTextMap] = useState<Localized<string>>({});
  const textMapRef = useRef<Readonly<Record<string, string>>>({});
  const [stateAssets, setStateAssets] = useState<readonly AssetSummaryView[]>([]);
  const [index, setIndex] = useState<LibraryIndex>(EMPTY_INDEX);
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const leaveTargetRef = useRef<string | null>(null);
  const skipRouteGuardRef = useRef(false);
  const activeLocaleInitializedRef = useRef(props.sourceLocale !== undefined);
  const sourceLocaleRef = useRef(initialSourceLocale);
  const userEditedTextRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const waitStateFirst = props.sourceLocale === undefined;
    const workPromise = client.getWorkContent(props.workId);
    const statePromise = waitStateFirst ? client.state().catch(() => null) : Promise.resolve(null);
    void Promise.all([workPromise, statePromise]).then(([result, stateResult]) => {
      if (!alive) {
        return;
      }
      if (stateResult !== null && stateResult.ok) {
        const locale = stateResult.value.project.site.sourceLocale;
        const nextLocales = stateResult.value.project.site.locales ?? [locale];
        activeLocaleInitializedRef.current = true;
        sourceLocaleRef.current = locale;
        setLocales(nextLocales);
        setActiveLocale(locale);
        setSourceLocale(locale);
        setStateAssets(stateResult.value.assets ?? []);
      }
      if (!result.ok) {
        setState({
          status: 'loadFailed',
          errorKind: result.errorKind,
          ...(result.precondition?.path === undefined ? {} : { path: result.precondition.path }),
        });
        return;
      }
      const title = readTitle(result.value.frontmatter);
      const loadedTitleLocalized = readLocalizedField(result.value.frontmatter, 'titleLocalized');
      const loadedTextMap = readLocalizedMap(result.value.frontmatter);
      const loadedCustomFields = readCustomFields(result.value.frontmatter);
      const loadedWithdrawn = result.value.frontmatter['withdrawn'] === true;
      const initialText = pickSourceText(loadedTextMap, sourceLocaleRef.current);
      setAssetId(readAssetId(result.value.frontmatter));
      setTitleLocalizedMap(loadedTitleLocalized);
      setDraftTitleLocalizedMap(loadedTitleLocalized);
      textMapRef.current = loadedTextMap;
      setTextMap(loadedTextMap);
      setDraftTextMap(loadedTextMap);
      setState({
        status: 'ready',
        title,
        body: result.value.body,
        textValue: initialText,
        customFields: loadedCustomFields,
        withdrawn: loadedWithdrawn,
        savedTitle: title,
        savedBody: result.value.body,
        savedTextValue: initialText,
        savedCustomFields: loadedCustomFields,
        savedWithdrawn: loadedWithdrawn,
        saving: false,
        outcome: null,
      });
    });
    return () => {
      alive = false;
    };
  }, [client, props.sourceLocale, props.workId]);

  useEffect(() => {
    let cancelled = false;
    void client.library().then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      const usageByAssetId: Record<string, AssetUsageView> = {};
      const assetBySingleWorkId: Record<string, string> = {};
      result.value.assets.forEach((asset) => {
        usageByAssetId[asset.id] = asset.usage;
        if (asset.usage.singleWorkId !== null) {
          assetBySingleWorkId[asset.usage.singleWorkId] = asset.id;
        }
      });
      setIndex({ usageByAssetId, assetBySingleWorkId });
    });
    void client.state().then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      const locale = result.value.project.site.sourceLocale;
      const nextLocales = result.value.project.site.locales ?? [locale];
      const isInitialSourceSync = !activeLocaleInitializedRef.current;
      activeLocaleInitializedRef.current = true;
      sourceLocaleRef.current = locale;
      setLocales(nextLocales);
      setActiveLocale((prev) =>
        isInitialSourceSync || !nextLocales.includes(prev) ? locale : prev,
      );
      setSourceLocale(locale);
      setStateAssets(result.value.assets ?? []);
      setState((current) => {
        if (current.status !== 'ready' || !isInitialSourceSync || userEditedTextRef.current) {
          return current;
        }
        const resolved = pickLocalizedText(textMapRef.current, locale, {
          allowEmpty: true,
          fallbackToFirst: false,
        });
        if (current.textValue === current.savedTextValue && current.textValue !== resolved) {
          return {
            ...current,
            textValue: resolved,
            savedTextValue: resolved,
          };
        }
        return current;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [client, props.assets, props.works]);

  const patchReady = useCallback((patch: (current: ReadyState) => ReadyState): void => {
    setState((current) => (current.status === 'ready' ? patch(current) : current));
  }, []);

  const onTitleChange = useCallback(
    (title: string): void => {
      patchReady((current) => ({ ...current, title }));
      setDraftTitleLocalizedMap((prev) => {
        if (!(sourceLocale in prev) && !(sourceLocale in titleLocalizedMap)) {
          return prev;
        }
        return { ...prev, [sourceLocale]: title };
      });
    },
    [patchReady, sourceLocale, titleLocalizedMap],
  );
  const onTitleLocalizedChange = useCallback((loc: string, value: string): void => {
    setDraftTitleLocalizedMap((prev) => ({ ...prev, [loc]: value }));
  }, []);
  const onBodyChange = useCallback(
    (body: string): void => patchReady((current) => ({ ...current, body })),
    [patchReady],
  );
  const onTextChange = useCallback(
    (textValue: string): void => {
      userEditedTextRef.current = true;
      setDraftTextMap((prev) => ({ ...prev, [activeLocale]: textValue }));
      patchReady((current) => ({ ...current, textValue }));
    },
    [activeLocale, patchReady],
  );
  const onLocaleChange = useCallback(
    (nextLocale: string): void => {
      setActiveLocale(nextLocale);
      patchReady((current) => ({
        ...current,
        textValue: draftTextMap[nextLocale] ?? textMap[nextLocale] ?? '',
        savedTextValue: textMap[nextLocale] ?? '',
      }));
    },
    [draftTextMap, patchReady, textMap],
  );
  const onCustomFieldsChange = useCallback(
    (customFields: readonly CustomFieldItem[]): void =>
      patchReady((current) => ({ ...current, customFields })),
    [patchReady],
  );
  const onWithdrawnChange = useCallback(
    (withdrawn: boolean): void => patchReady((current) => ({ ...current, withdrawn })),
    [patchReady],
  );

  const onSave = useCallback((): void => {
    if (readOnly || state.status !== 'ready' || state.saving) {
      return;
    }
    if (countGraphemes(state.title) > TITLE_LIMIT) {
      return; // I-03：超限不自动截断，也不提交
    }
    const overLocalizedTitle = Object.values(draftTitleLocalizedMap).some(
      (val) => val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT,
    );
    if (overLocalizedTitle) {
      return;
    }
    const { title, body } = state;
    const textValue = state.textValue ?? '';
    const customFields = state.customFields ?? [];
    const withdrawn = state.withdrawn === true;
    const cleanedTitleLocalized = cleanLocalizedRecord(draftTitleLocalizedMap);
    const hadTitleLocalized = Object.keys(cleanLocalizedRecord(titleLocalizedMap)).length > 0;
    let titleLocalizedPatch: Record<string, string> | null | undefined;
    if (Object.keys(cleanedTitleLocalized).length > 0) {
      if (title.trim().length > 0) {
        cleanedTitleLocalized[sourceLocale] = title.trim();
      } else {
        delete cleanedTitleLocalized[sourceLocale];
      }
      titleLocalizedPatch =
        Object.keys(cleanedTitleLocalized).length > 0 ? cleanedTitleLocalized : null;
    } else if (hadTitleLocalized) {
      titleLocalizedPatch = null;
    }
    const nextText: Record<string, string> = {};
    for (const [key, value] of Object.entries(textMap)) {
      if (typeof value === 'string') {
        nextText[key] = value;
      }
    }
    for (const [key, value] of Object.entries(draftTextMap)) {
      if (typeof value === 'string') {
        nextText[key] = value;
      }
    }
    nextText[activeLocale] = textValue;
    const nextCustomFields = customFields.map((field) => ({
      key: field.key,
      label: field.label,
      value: field.value,
    }));
    const hasPhotoSwap = pendingAssetId !== null && pendingAssetId !== assetId;
    const patch: Record<string, unknown> = {
      title,
      body,
      text: nextText,
      customFields: nextCustomFields,
      withdrawn,
      ...(titleLocalizedPatch === undefined ? {} : { titleLocalized: titleLocalizedPatch }),
      ...(hasPhotoSwap ? { assetId: pendingAssetId } : {}),
    };
    patchReady((current) => ({ ...current, saving: true }));
    void client.saveWork(props.workId, patch).then((result) => {
      if (result.ok) {
        const nextSavedTitleLocalized =
          titleLocalizedPatch === undefined || titleLocalizedPatch === null
            ? {}
            : titleLocalizedPatch;
        setTitleLocalizedMap(nextSavedTitleLocalized);
        setDraftTitleLocalizedMap(nextSavedTitleLocalized);
        const updatedMap = nextText;
        textMapRef.current = updatedMap;
        setTextMap(updatedMap);
        setDraftTextMap(updatedMap);
        if (hasPhotoSwap && pendingAssetId !== null) {
          setAssetId(pendingAssetId);
          setPendingAssetId(null);
        }
        patchReady((current) => ({
          ...current,
          saving: false,
          savedTitle: title,
          savedBody: body,
          savedTextValue: textValue,
          savedCustomFields: nextCustomFields,
          savedWithdrawn: withdrawn,
          outcome: { kind: 'saved' },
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
          },
        }));
      }
    });
  }, [
    activeLocale,
    assetId,
    client,
    draftTextMap,
    draftTitleLocalizedMap,
    patchReady,
    pendingAssetId,
    props,
    readOnly,
    sourceLocale,
    state,
    textMap,
    titleLocalizedMap,
  ]);

  const effectiveAssetId = pendingAssetId ?? assetId;
  const hasPendingPhotoReplacement = pendingAssetId !== null && pendingAssetId !== assetId;
  const hasMultiLocaleTextDiff = Object.keys({ ...textMap, ...draftTextMap }).some(
    (loc) => (draftTextMap[loc] ?? '') !== (textMap[loc] ?? ''),
  );
  const hasTitleLocalizedDiff = !localizedRecordsEqual(draftTitleLocalizedMap, titleLocalizedMap);

  const dirty =
    state.status === 'ready' &&
    (state.title !== state.savedTitle ||
      state.body !== state.savedBody ||
      (state.textValue ?? '') !== (state.savedTextValue ?? '') ||
      (state.withdrawn === true) !== (state.savedWithdrawn === true) ||
      !customFieldsEqual(state.customFields ?? [], state.savedCustomFields ?? []) ||
      hasPendingPhotoReplacement ||
      hasMultiLocaleTextDiff ||
      hasTitleLocalizedDiff);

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
      if (!window.confirm(pickText(LEAVE_CONFIRM_TEXT, lang))) {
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
  }, [dirty, lang]);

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
      (countGraphemes(state.title) > TITLE_LIMIT ||
        Object.values(draftTitleLocalizedMap).some(
          (val) => val.trim().length > 0 && countGraphemes(val) > TITLE_LIMIT,
        ))
    ) {
      setPendingHash(null); // 超限先回去改标题；字段错误已经给出原因
      return;
    }
    leaveTargetRef.current = pendingHash;
    onSave();
  }, [draftTitleLocalizedMap, onSave, pendingHash, readOnly, state]);

  const mergedAssets = useMemo((): readonly AssetSummaryView[] => {
    const propAssets = props.assets ?? [];
    if (stateAssets.length === 0) {
      return propAssets;
    }
    const byId = new Map(stateAssets.map((asset) => [asset.id, asset]));
    return propAssets.map((asset) => ({ ...asset, ...(byId.get(asset.id) ?? {}) }));
  }, [props.assets, stateAssets]);

  const availableReplacementAssets = useMemo((): readonly WorkEditorPhoto[] => {
    const usedByOtherSingle = new Set<string>();
    for (const work of props.works ?? []) {
      if (work.kind === 'single' && work.id !== props.workId) {
        const aId = index.assetBySingleWorkId[work.id] ?? work.coverAssetId;
        if (aId !== null) {
          usedByOtherSingle.add(aId);
        }
      }
    }
    return mergedAssets
      .filter((asset) => asset.id !== effectiveAssetId && !usedByOtherSingle.has(asset.id))
      .map((asset) => ({
        assetId: asset.id,
        width: asset.width,
        height: asset.height,
        ...(asset.rawWidth === undefined ? {} : { rawWidth: asset.rawWidth }),
        ...(asset.rawHeight === undefined ? {} : { rawHeight: asset.rawHeight }),
        ...(asset.rotation === undefined ? {} : { rotation: asset.rotation }),
        ...(asset.focalPoint === undefined ? {} : { focalPoint: asset.focalPoint }),
        mime: asset.mime,
        path: asset.path,
        sha256: asset.sha256,
        ...(asset.exif === undefined ? {} : { exif: asset.exif }),
        ...(asset.params === undefined ? {} : { params: asset.params }),
        ...(asset.locationName === undefined ? {} : { locationName: asset.locationName }),
        ...(asset.text === undefined ? {} : { assetText: asset.text }),
      }));
  }, [effectiveAssetId, index.assetBySingleWorkId, mergedAssets, props.workId, props.works]);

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

  const handleRescanExif = useCallback((): void => {
    if (readOnly || rescanningExif) {
      return;
    }
    setRescanningExif(true);
    setRescanExifStatus(null);
    void client.rescanAssetsExif().then(async (res) => {
      setRescanningExif(false);
      if (res.ok) {
        setRescanExifStatus({ ok: true, updated: res.value.updated });
        const stateRes = await client.state();
        if (stateRes.ok) {
          setStateAssets(stateRes.value.assets ?? []);
        }
        props.onSaved?.();
      } else {
        setRescanExifStatus({ ok: false });
      }
    });
  }, [client, props, readOnly, rescanningExif]);

  const rescanExifMessage =
    rescanExifStatus === null
      ? null
      : rescanExifStatus.ok
        ? interpolate(pickText(RESCAN_EXIF_TEXT, lang).updated, {
            count: rescanExifStatus.updated,
          })
        : pickText(RESCAN_EXIF_TEXT, lang).failed;

  return (
    <WorkEditorView
      lang={lang}
      sourceLocale={sourceLocale}
      locales={locales}
      activeLocale={activeLocale}
      onLocaleChange={onLocaleChange}
      availableReplacementAssets={availableReplacementAssets}
      onReplaceAsset={setPendingAssetId}
      hasPendingPhotoReplacement={hasPendingPhotoReplacement}
      dirty={dirty}
      onRescanExif={handleRescanExif}
      onSaveAssetPatch={handleSaveAssetPatch}
      rescanningExif={rescanningExif}
      rescanExifMessage={rescanExifMessage}
      state={state}
      media={buildMedia(
        props.workId,
        props.works ?? [],
        mergedAssets,
        state,
        effectiveAssetId,
        index,
      )}
      leaveOpen={pendingHash !== null}
      onTitleChange={onTitleChange}
      titleLocalized={draftTitleLocalizedMap}
      onTitleLocalizedChange={onTitleLocalizedChange}
      textLocalized={draftTextMap}
      onBodyChange={onBodyChange}
      onTextChange={onTextChange}
      onCustomFieldsChange={onCustomFieldsChange}
      onWithdrawnChange={onWithdrawnChange}
      readOnly={readOnly}
      onSave={onSave}
      onLeaveStay={onLeaveStay}
      onLeaveDiscard={onLeaveDiscard}
      onLeaveSave={onLeaveSave}
    />
  );
}

function buildMedia(
  currentWorkId: string,
  works: readonly WorkSummaryView[],
  assets: readonly AssetSummaryView[],
  state: WorkEditorViewState,
  assetId: string | null,
  index: LibraryIndex,
): WorkEditorMedia {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const titleById = new Map(works.map((work) => [work.id, work.title]));

  const currentAsset = assetId === null ? undefined : assetById.get(assetId);
  const usage = currentAsset === undefined ? undefined : index.usageByAssetId[currentAsset.id];
  const usages: WorkEditorUsageRef[] =
    usage === undefined
      ? []
      : usage.seriesWorkIds.map((id) => ({ workId: id, title: titleById.get(id) ?? '' }));

  const strip: WorkEditorStripItem[] = works
    .filter((work) => work.kind === 'single')
    .map((work) => ({
      workId: work.id,
      title: work.title,
      assetId: index.assetBySingleWorkId[work.id] ?? null,
      current: work.id === currentWorkId,
    }));
  if (!strip.some((item) => item.current)) {
    strip.unshift({
      workId: currentWorkId,
      title: state.status === 'ready' ? state.title : '',
      assetId: currentAsset?.id ?? null,
      current: true,
    });
  }

  return {
    photo:
      currentAsset === undefined
        ? null
        : {
            assetId: currentAsset.id,
            width: currentAsset.width,
            height: currentAsset.height,
            ...(currentAsset.rawWidth === undefined ? {} : { rawWidth: currentAsset.rawWidth }),
            ...(currentAsset.rawHeight === undefined ? {} : { rawHeight: currentAsset.rawHeight }),
            ...(currentAsset.rotation === undefined ? {} : { rotation: currentAsset.rotation }),
            ...(currentAsset.focalPoint === undefined
              ? {}
              : { focalPoint: currentAsset.focalPoint }),
            mime: currentAsset.mime,
            path: currentAsset.path,
            sha256: currentAsset.sha256,
            ...(currentAsset.exif === undefined ? {} : { exif: currentAsset.exif }),
            ...(currentAsset.params === undefined ? {} : { params: currentAsset.params }),
            ...(currentAsset.locationName === undefined
              ? {}
              : { locationName: currentAsset.locationName }),
            ...(currentAsset.text === undefined ? {} : { assetText: currentAsset.text }),
          },
    strip,
    usages,
  };
}

/** 保存条上的本地时刻：`HH:mm`（24 小时制，跨平台一致，不依赖 locale 输出）。 */
function clockTime(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}
