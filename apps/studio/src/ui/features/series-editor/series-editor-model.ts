/**
 * 组照编辑的草稿运算（纯函数；react-refresh 要求组件文件只导出组件，所以单独
 * 成文件）。schema 与「封面必须在成员里」的权威在服务端 / 检查器（data-model.md
 * I-06），这里只保证界面自己不发非法补丁：成员至少剩一张才允许移出，移出封面成员时
 * 封面回落「跟随首张」（`coverAssetId: null`），支持逐张分镜说明 `sceneNotes`（纯 string）
 * 与自定义字段 `customFields` 的增量补丁计算。
 */
import { interpolate, pickText, type Locale } from '../../app/messages.js';
import type { WorkContentPayload } from '../../data/types.js';

export interface SeriesCustomField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

/** 组照编辑的一份草稿（当前值）；`saved` 是上次落盘值，脏标记 = 两者不等。 */
export interface SeriesDraft {
  readonly title: string;
  /** 可选多语言标题映射（ADR-0117）：`Record<locale, string>`。 */
  readonly titleLocalized?: Readonly<Record<string, string>>;
  /** 成员 assetId，有序（展示顺序即此顺序）。 */
  readonly members: readonly string[];
  /** null = 跟随首张（data-model.md §5 的 M04-R02）。 */
  readonly coverAssetId: string | null;
  /** 逐张分镜说明：`Record<assetId, string>`（纯 string，非 Localized）。 */
  readonly sceneNotes?: Readonly<Record<string, string>>;
  /** 可选多语言逐张分镜说明（ADR-0117）：`Record<assetId, Record<locale, string>>`。 */
  readonly sceneNotesLocalized?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** 自定义文字字段：`Array<{ key, label, value }>`。 */
  readonly customFields?: readonly SeriesCustomField[];
  /** 整组简短文字（Localized）与长故事正文（Markdown 正文）。 */
  readonly text?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** 撤下（不在网站公开出现）。 */
  readonly withdrawn?: boolean;
}

export type MemberMove = 'up' | 'down';

function readSceneNotes(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && value.length > 0) {
      result[key] = value;
    }
  }
  return result;
}

function readCustomFields(raw: unknown): SeriesCustomField[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: SeriesCustomField[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    result.push({
      key: typeof record['key'] === 'string' ? record['key'] : '',
      label: typeof record['label'] === 'string' ? record['label'] : '',
      value: typeof record['value'] === 'string' ? record['value'] : '',
    });
  }
  return result;
}

function readTextMap(raw: unknown): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > 0) {
      out[k] = v;
    }
  }
  return out;
}

function readSceneNotesLocalized(raw: unknown): Record<string, Record<string, string>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, Record<string, string>> = {};
  for (const [assetId, locMap] of Object.entries(raw as Record<string, unknown>)) {
    const cleaned = readTextMap(locMap);
    if (Object.keys(cleaned).length > 0) {
      out[assetId] = cleaned;
    }
  }
  return out;
}

/** 从 `GET /api/content/work/:id` 的 frontmatter 读草稿；不是组照（kind ≠ series）回 null。 */
export function draftFromFrontmatter(
  frontmatter: Readonly<Record<string, unknown>>,
  body?: string,
): SeriesDraft | null {
  if (frontmatter['kind'] !== 'series') {
    return null;
  }
  const rawMembers = frontmatter['members'];
  const members = Array.isArray(rawMembers)
    ? rawMembers.filter((id): id is string => typeof id === 'string')
    : [];
  const rawCover = frontmatter['coverAssetId'];
  const titleLocalized = readTextMap(frontmatter['titleLocalized']);
  const sceneNotes = readSceneNotes(frontmatter['sceneNotes']);
  const sceneNotesLocalized = readSceneNotesLocalized(frontmatter['sceneNotesLocalized']);
  const customFields = readCustomFields(frontmatter['customFields']);
  const textMap = readTextMap(frontmatter['text']);
  const withdrawn = frontmatter['withdrawn'] === true;
  return {
    title: typeof frontmatter['title'] === 'string' ? frontmatter['title'] : '',
    ...(Object.keys(titleLocalized).length > 0 ? { titleLocalized } : {}),
    members,
    coverAssetId: typeof rawCover === 'string' ? rawCover : null,
    ...(Object.keys(sceneNotes).length > 0 ? { sceneNotes } : {}),
    ...(Object.keys(sceneNotesLocalized).length > 0 ? { sceneNotesLocalized } : {}),
    ...(customFields.length > 0 ? { customFields } : {}),
    ...(Object.keys(textMap).length > 0 ? { text: textMap } : {}),
    ...(body !== undefined && body.length > 0 ? { body } : {}),
    ...(withdrawn ? { withdrawn: true } : {}),
  };
}

/** 上移 / 下移：与相邻成员交换；已在边界时原样返回（按钮同时会禁用）。 */
export function moveMember(
  members: readonly string[],
  id: string,
  direction: MemberMove,
): readonly string[] {
  const index = members.indexOf(id);
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= members.length) {
    return members;
  }
  const next = [...members];
  next[index] = members[target] as string;
  next[target] = id;
  return next;
}

/** 组照至少要有一名成员（WorkSchema `members.min(1)`）；false 时界面禁用移出按钮。 */
export function canRemoveMember(members: readonly string[]): boolean {
  return members.length > 1;
}

/**
 * 移出成员。被移出的是封面时封面回落 `null`（跟随首张）——界面不发
 * `coverAssetId ∉ members` 的补丁，避免保存后落一条 `work.cover_not_in_members` 诊断。
 */
export function removeMember(draft: SeriesDraft, id: string): SeriesDraft {
  if (!draft.members.includes(id)) {
    return draft;
  }
  const nextMembers = draft.members.filter((member) => member !== id);
  const nextCover = draft.coverAssetId === id ? null : draft.coverAssetId;
  const hasNote = draft.sceneNotes !== undefined && id in draft.sceneNotes;
  const hasLocNote = draft.sceneNotesLocalized !== undefined && id in draft.sceneNotesLocalized;
  if (!hasNote && !hasLocNote) {
    return {
      ...draft,
      members: nextMembers,
      coverAssetId: nextCover,
    };
  }
  let nextSceneNotes = draft.sceneNotes;
  if (hasNote && draft.sceneNotes !== undefined) {
    const { [id]: _removed, ...restNotes } = draft.sceneNotes;
    nextSceneNotes = restNotes;
  }
  let nextSceneNotesLocalized = draft.sceneNotesLocalized;
  if (hasLocNote && draft.sceneNotesLocalized !== undefined) {
    const { [id]: _removedLoc, ...restLocNotes } = draft.sceneNotesLocalized;
    nextSceneNotesLocalized = restLocNotes;
  }
  return {
    ...draft,
    members: nextMembers,
    coverAssetId: nextCover,
    ...(nextSceneNotes === undefined ? {} : { sceneNotes: nextSceneNotes }),
    ...(nextSceneNotesLocalized === undefined
      ? {}
      : { sceneNotesLocalized: nextSceneNotesLocalized }),
  };
}

/** 设封面：把封面钉在某个成员上（`coverAssetId: <id>`；须是成员，调用方保证）。 */
export function setCover(draft: SeriesDraft, id: string): SeriesDraft {
  if (!draft.members.includes(id)) {
    return draft;
  }
  return { ...draft, coverAssetId: id };
}

/** 封面回到「跟随首张」（成员重排后封面自动跟着动，M04-R02）。 */
export function coverFollowsFirst(draft: SeriesDraft): SeriesDraft {
  return { ...draft, coverAssetId: null };
}

/** 更新某张成员照片的现场分镜说明（纯 string）。 */
export function setSceneNote(draft: SeriesDraft, assetId: string, note: string): SeriesDraft {
  const current = draft.sceneNotes ?? {};
  const next: Record<string, string> = { ...current };
  if (note.length === 0) {
    delete next[assetId];
  } else {
    next[assetId] = note;
  }
  return { ...draft, sceneNotes: next };
}

/** 更新组照某语言标题（ADR-0117）。 */
export function setSeriesTitleLocalized(
  draft: SeriesDraft,
  locale: string,
  value: string,
): SeriesDraft {
  const next: Record<string, string> = { ...(draft.titleLocalized ?? {}) };
  if (value.trim().length === 0) {
    delete next[locale];
  } else {
    next[locale] = value;
  }
  return { ...draft, titleLocalized: next };
}

/** 更新某张成员照片的指定语言分镜说明（ADR-0117）。 */
export function setSeriesSceneNoteLocalized(
  draft: SeriesDraft,
  assetId: string,
  locale: string,
  note: string,
): SeriesDraft {
  const nextAll: Record<string, Record<string, string>> = {};
  for (const [id, map] of Object.entries(draft.sceneNotesLocalized ?? {})) {
    nextAll[id] = { ...map };
  }
  const currentOne = { ...(nextAll[assetId] ?? {}) };
  if (note.trim().length === 0) {
    delete currentOne[locale];
  } else {
    currentOne[locale] = note;
  }
  if (Object.keys(currentOne).length === 0) {
    delete nextAll[assetId];
  } else {
    nextAll[assetId] = currentOne;
  }
  return { ...draft, sceneNotesLocalized: nextAll };
}

/** 追加成员照片（自动跳过已在组内的成员）。 */
export function appendMembers(draft: SeriesDraft, assetIds: readonly string[]): SeriesDraft {
  const existing = new Set(draft.members);
  const additions = assetIds.filter((id) => !existing.has(id));
  if (additions.length === 0) {
    return draft;
  }
  return {
    ...draft,
    members: [...draft.members, ...additions],
  };
}

/** 更新整组文本字段。 */
export function setSeriesText(draft: SeriesDraft, locale: string, value: string): SeriesDraft {
  const next: Record<string, string> = { ...(draft.text ?? {}) };
  if (value.length === 0) {
    delete next[locale];
  } else {
    next[locale] = value;
  }
  return { ...draft, text: next };
}

/** 更新自定义字段列表。 */
export function setCustomFields(
  draft: SeriesDraft,
  customFields: readonly SeriesCustomField[],
): SeriesDraft {
  return { ...draft, customFields: [...customFields] };
}

function normalizeSceneNotes(
  notes: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> {
  if (notes === undefined) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(notes)) {
    if (val.length > 0) {
      out[key] = val;
    }
  }
  return out;
}

function sceneNotesDiffer(
  a: Readonly<Record<string, string>> | undefined,
  b: Readonly<Record<string, string>> | undefined,
): boolean {
  const na = normalizeSceneNotes(a);
  const nb = normalizeSceneNotes(b);
  const keysA = Object.keys(na);
  const keysB = Object.keys(nb);
  if (keysA.length !== keysB.length) {
    return true;
  }
  return keysA.some((key) => na[key] !== nb[key]);
}

function customFieldsDiffer(
  a: readonly SeriesCustomField[] | undefined,
  b: readonly SeriesCustomField[] | undefined,
): boolean {
  const fa = a ?? [];
  const fb = b ?? [];
  if (fa.length !== fb.length) {
    return true;
  }
  return fa.some(
    (item, idx) =>
      item.key !== fb[idx]?.key || item.label !== fb[idx]?.label || item.value !== fb[idx]?.value,
  );
}

function normalizeSceneNotesLocalized(
  notes: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
): Record<string, Record<string, string>> {
  if (notes === undefined) {
    return {};
  }
  const out: Record<string, Record<string, string>> = {};
  for (const [assetId, locMap] of Object.entries(notes)) {
    const cleaned = normalizeSceneNotes(locMap);
    if (Object.keys(cleaned).length > 0) {
      out[assetId] = cleaned;
    }
  }
  return out;
}

function sceneNotesLocalizedDiffer(
  a: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
  b: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
): boolean {
  const na = normalizeSceneNotesLocalized(a);
  const nb = normalizeSceneNotesLocalized(b);
  const idsA = Object.keys(na);
  const idsB = Object.keys(nb);
  if (idsA.length !== idsB.length) {
    return true;
  }
  return idsA.some((assetId) => sceneNotesDiffer(na[assetId], nb[assetId]));
}

export function isDirty(draft: SeriesDraft, saved: SeriesDraft): boolean {
  return (
    draft.title !== saved.title ||
    sceneNotesDiffer(draft.titleLocalized, saved.titleLocalized) ||
    draft.coverAssetId !== saved.coverAssetId ||
    membersDiffer(draft.members, saved.members) ||
    sceneNotesDiffer(draft.sceneNotes, saved.sceneNotes) ||
    sceneNotesLocalizedDiffer(draft.sceneNotesLocalized, saved.sceneNotesLocalized) ||
    sceneNotesDiffer(draft.text, saved.text) ||
    (draft.body ?? '') !== (saved.body ?? '') ||
    (draft.withdrawn === true) !== (saved.withdrawn === true) ||
    customFieldsDiffer(draft.customFields, saved.customFields)
  );
}

function membersDiffer(a: readonly string[], b: readonly string[]): boolean {
  return a.length !== b.length || a.some((member, index) => member !== b[index]);
}

/** 保存补丁：只带相对 `saved` 真正改过的键（顶层字段替换语义下，未改的键不覆盖）。 */
export function buildPatch(
  draft: SeriesDraft,
  saved: SeriesDraft,
  sourceLocale?: string,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (draft.title !== saved.title) {
    patch['title'] = draft.title;
  }
  if (sceneNotesDiffer(draft.titleLocalized, saved.titleLocalized)) {
    const cleanedTitleLoc: Record<string, string> = {};
    for (const [loc, val] of Object.entries(draft.titleLocalized ?? {})) {
      const trimmed = val.trim();
      if (trimmed.length > 0) {
        cleanedTitleLoc[loc] = trimmed;
      }
    }
    if (Object.keys(cleanedTitleLoc).length === 0) {
      patch['titleLocalized'] = null;
    } else {
      if (sourceLocale !== undefined) {
        if (draft.title.trim().length > 0) {
          cleanedTitleLoc[sourceLocale] = draft.title.trim();
        } else {
          delete cleanedTitleLoc[sourceLocale];
        }
      }
      patch['titleLocalized'] = Object.keys(cleanedTitleLoc).length === 0 ? null : cleanedTitleLoc;
    }
  }
  if (draft.coverAssetId !== saved.coverAssetId) {
    patch['coverAssetId'] = draft.coverAssetId;
  }
  if (membersDiffer(draft.members, saved.members)) {
    patch['members'] = [...draft.members];
  }
  const notesChanged = sceneNotesDiffer(draft.sceneNotes, saved.sceneNotes);
  const notesLocChanged = sceneNotesLocalizedDiffer(
    draft.sceneNotesLocalized,
    saved.sceneNotesLocalized,
  );
  if (notesChanged) {
    patch['sceneNotes'] = normalizeSceneNotes(draft.sceneNotes);
  }
  if (notesLocChanged) {
    const cleanedAll = normalizeSceneNotesLocalized(draft.sceneNotesLocalized);
    if (Object.keys(cleanedAll).length === 0) {
      patch['sceneNotesLocalized'] = null;
    } else {
      patch['sceneNotesLocalized'] = cleanedAll;
    }
  }
  if (sceneNotesDiffer(draft.text, saved.text)) {
    patch['text'] = normalizeSceneNotes(draft.text);
  }
  if ((draft.body ?? '') !== (saved.body ?? '')) {
    patch['body'] = draft.body ?? '';
  }
  if ((draft.withdrawn === true) !== (saved.withdrawn === true)) {
    patch['withdrawn'] = draft.withdrawn === true;
  }
  if (customFieldsDiffer(draft.customFields, saved.customFields)) {
    patch['customFields'] = (draft.customFields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      value: field.value,
    }));
  }
  return patch;
}

/** 成员行的展示名：素材列表里有就标题，没有（容错读漏掉等）回落显示 id 原样。 */
export function memberLabel(
  members: readonly { readonly id: string; readonly title: string }[],
  id: string,
): string {
  return members.find((asset) => asset.id === id)?.title ?? id;
}

/** 从 `GET /api/content/work/:id` 载荷读草稿的便捷入口（kind 非 series 回 null）。 */
export function draftFromWorkContent(content: WorkContentPayload): SeriesDraft | null {
  return draftFromFrontmatter(content.frontmatter, content.body);
}

export const SERIES_RESCAN_EXIF_TEXT: Readonly<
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

export function formatSeriesRescanExifMessage(
  lang: Locale,
  result: { readonly ok: true; readonly updated: number } | { readonly ok: false },
): string {
  const table = pickText(SERIES_RESCAN_EXIF_TEXT, lang);
  return result.ok ? interpolate(table.updated, { count: result.updated }) : table.failed;
}
