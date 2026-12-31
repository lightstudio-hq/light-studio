/**
 * 页面编辑的纯函数层（Wave 4 S5；ADR-0026 §3-4 拍板后正文开放；Wave 9 S3 模块
 * 字段编辑；Wave 12 S2 正文与导航退场）：frontmatter ↔ 编辑草稿 ↔ 保存补丁。
 *
 * 契约口径（studio-http.md §3 注 + data-model.md §6.2）：
 * - `POST /api/save` 的 `kind: 'page'` 补丁按**顶层字段替换**。界面只发
 *   title / intro / withdrawn / modules 四键：`body` 正文自 ADR-0058 / D-197
 *   （Wave 12 S2）退出界面编辑（服务器特权与已存正文一字不动，编辑器不再读写）；
 *   `inNavigation` 自 ADR-0057 / D-196 起由 `Project.navigation` 派生（页面补丁
 *   不再发送，导航在 `#/navigation` 编辑、保存时服务端回写镜像）；parentId /
 *   order 也不进补丁（12-B S7 的结构路由）；
 * - 「简介」编辑的是 frontmatter 的 `intro`（Localized<string>）源语言那条，
 *   其它语言键保留。
 *
 * S3 的模块编辑仍然只改 `modules` 数组里的对象，不改模块类型：`content` 是
 * 渲染与编辑用的 typed 视图，`raw` 是 frontmatter 原对象；每次字段修改都从
 * `raw` 展开出新对象，未动的模块保持引用不变（脏标记按引用比对）。Wave 12 S3
 * 补齐新建（insertModule）/ 复制（duplicateModule）/ 任意位移（moveModuleTo），
 * 三者都做 catalog section 目标重映射（任务书 §2.5）。
 */
import { pickLocalizedText } from '@psb/i18n';

import type { CollectionSummaryView, Localized } from '../../data/types.js';
import { PageLayoutSchema, type PageLayout } from '@psb/core-schema';

/** 目录条目的目标（data-model.md §6.3）：section 的 index 是**本页模块下标**。 */
export type CatalogTargetDraft =
  | Readonly<{ kind: 'page'; pageId: string }>
  | Readonly<{ kind: 'section'; index: number }>
  | Readonly<{ kind: 'missing' }>;

/** 目录条目（catalog.entries[]）的编辑视图。 */
export interface CatalogEntryDraft {
  readonly title: string;
  readonly intro: string;
  readonly imageAssetId: string | null;
  readonly target: CatalogTargetDraft;
  readonly showCount: boolean;
}

/** 展列/章节取材（GallerySourceSchema 的编辑视图）。 */
export type GallerySourceDraft =
  | Readonly<{ mode: 'follow'; collectionId: string; includeDescendants: boolean }>
  | Readonly<{ mode: 'fixed'; workIds: readonly string[] }>;

/** 一个模块的编辑视图；unknown 只读（不冒充三类中的任何一类）。 */
export type PageModuleContent =
  | Readonly<{ type: 'catalog'; entries: readonly CatalogEntryDraft[] }>
  | Readonly<{
      type: 'section';
      title: string;
      intro: Readonly<Record<string, string>>;
      source: GallerySourceDraft | null;
    }>
  | Readonly<{ type: 'gallery'; title: string; source: GallerySourceDraft | null }>
  | Readonly<{ type: 'unknown' }>;

/**
 * 一个模块的编辑视图：`raw` 是 frontmatter 里的**原对象**（编排时原样搬移/
 * 移除；字段修改时从它展开），`display` 是列表要显示的关键字段摘要，
 * `content` 是字段编辑用的 typed 视图。
 */
export interface PageModuleDraft {
  readonly raw: Readonly<Record<string, unknown>>;
  readonly display: {
    readonly type: 'catalog' | 'section' | 'gallery' | 'unknown';
    /** section / gallery 的标题；catalog 没有标题字段，给 null。 */
    readonly title: string | null;
    /** 条目数：catalog 的 entries、fixed 取材的 workIds；follow 取不出来，给 null。 */
    readonly entryCount: number | null;
    /** 取材方式（source.mode）：follow / fixed；catalog 没有取材，给 null。 */
    readonly sourceKind: 'follow' | 'fixed' | null;
  };
  readonly content: PageModuleContent;
}

/**
 * 编辑器草稿：可编辑 frontmatter 字段 + 模块数组。intro 源语言那条在 `intro`，
 * 其余语言键在 `introLocales`（S9 多语言填充；标题是纯字符串不参与，ADR-0058
 * 的正文不回来）。
 */
export interface PageDraft {
  readonly title: string;
  readonly titleLocalized?: Readonly<Record<string, string>>;
  readonly intro: string;
  readonly introLocales: Readonly<Record<string, string>>;
  readonly withdrawn: boolean;
  readonly modules: readonly PageModuleDraft[];
  readonly layout?: PageLayout;
}

/** 上次落盘的一组草稿（脏标记 = 当前草稿 ≠ 落盘值）。 */
export type PageSaved = PageDraft;

/**
 * 从 frontmatter 读出草稿：宽容缺省——title/intro 缺失给空串，布尔缺失给 false。
 * 正文不进草稿（ADR-0058 / D-197：界面不再读写页面 body，服务器特权保留）；
 * `inNavigation` 不进草稿（ADR-0057 / D-196：由导航派生，检查器只展示）。
 */
export function readPageDraft(
  frontmatter: Readonly<Record<string, unknown>>,
  sourceLocale: string,
): PageDraft {
  const title = frontmatter['title'];
  const intro = frontmatter['intro'];
  const titleLocalized = localizedStrings(
    typeof frontmatter['titleLocalized'] === 'object' && frontmatter['titleLocalized'] !== null
      ? (frontmatter['titleLocalized'] as Readonly<Record<string, unknown>>)
      : {},
  );
  return {
    title: typeof title === 'string' ? title : '',
    ...(Object.keys(titleLocalized).length > 0 ? { titleLocalized } : {}),
    intro: introText(intro, sourceLocale),
    introLocales: otherLocaleIntros(intro, sourceLocale),
    withdrawn: frontmatter['withdrawn'] === true,
    modules: 'layout' in frontmatter ? [] : readModules(frontmatter),
    ...('layout' in frontmatter ? { layout: PageLayoutSchema.parse(frontmatter['layout']) } : {}),
  };
}

/** intro 映射里源语言之外的字符串键（S9 多语言 tab 的草稿来源）。 */
function otherLocaleIntros(intro: unknown, sourceLocale: string): Readonly<Record<string, string>> {
  if (typeof intro !== 'object' || intro === null) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [locale, value] of Object.entries(intro as Record<string, unknown>)) {
    if (locale !== sourceLocale && typeof value === 'string') {
      result[locale] = value;
    }
  }
  return result;
}

/** Localized 映射里按 BCP-47 同源回退取源语言那条；缺该键回退第一条字符串值，都没有给空串。 */
export function localizedIntroText(intro: unknown, sourceLocale: string): string {
  return pickLocalizedText(intro, sourceLocale, { allowEmpty: true });
}

/** 页面列表与编辑器共用的简介取值入口（取源语言那条，缺键回退第一条）。 */
const introText = localizedIntroText;

/**
 * 保存补丁：只发四个可编辑 frontmatter 键（ADR-0057 / D-196、ADR-0058 / D-197：
 * 不发 `inNavigation`（导航派生）也不发 `body`（正文退场））；intro 用「读盘时的
 * 完整映射 + 源语言新值」替换，其它语言键不丢。全量替换与作品编辑同款（值相同的
 * 服务端合并无副作用）。
 */
export function buildPagePatch(
  draft: PageDraft,
  introAll: Readonly<Record<string, unknown>>,
  sourceLocale: string,
): Readonly<Record<string, unknown>> {
  const nextIntro: Localized<string> = {
    ...localizedStrings(introAll),
    [sourceLocale]: draft.intro,
    ...draft.introLocales,
  };
  const nextTitleLocalized: Record<string, string> = {};
  if (draft.titleLocalized !== undefined) {
    for (const [loc, val] of Object.entries(draft.titleLocalized)) {
      if (val.trim() !== '') {
        nextTitleLocalized[loc] = val.trim();
      }
    }
    if (draft.title.trim() !== '' && Object.keys(nextTitleLocalized).length > 0) {
      nextTitleLocalized[sourceLocale] = draft.title.trim();
    }
  }
  return {
    title: draft.title,
    ...(draft.titleLocalized !== undefined
      ? {
          titleLocalized: Object.keys(nextTitleLocalized).length > 0 ? nextTitleLocalized : null,
        }
      : {}),
    intro: nextIntro,
    withdrawn: draft.withdrawn,
    // 顶层字段替换：数组整体发回。编排只动顺序与成员，字段编辑只动 raw 的
    // 展开副本；服务端 PageSchema（ModuleSchema）会校验形状——形状坏了是
    // schema 失败，不是静默落盘。
    ...(draft.layout === undefined
      ? { modules: draft.modules.map((module) => module.raw) }
      : { layout: draft.layout }),
  };
}

/** 浅比较两个字符串映射（键集合与值都相同才算同；S9 的 introLocales 脏标记用）。 */
function sameStringMap(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => left[key] === right[key]);
}

function localizedStrings(introAll: Readonly<Record<string, unknown>>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(introAll)) {
    if (typeof value === 'string') {
      result[key] = value;
    }
  }
  return result;
}

/**
 * 脏标记：title/intro/withdrawn 任一不同，或模块数组的顺序/成员/字段变了
 * （body / inNavigation 已退场，不参与比较）。
 *
 * 模块按**位置 + raw 引用**比对：编排操作只搬引用，字段编辑从 raw 展开新对象；
 * 引用不同即脏。同值修改由各 update 函数提前返回原数组，不会制造假脏标记。
 */
export function isPageDirty(draft: PageDraft, saved: PageSaved): boolean {
  if (draft.layout !== saved.layout) return true;
  if (
    draft.title !== saved.title ||
    draft.intro !== saved.intro ||
    draft.withdrawn !== saved.withdrawn ||
    !sameStringMap(draft.titleLocalized ?? {}, saved.titleLocalized ?? {}) ||
    !sameStringMap(draft.introLocales, saved.introLocales)
  ) {
    return true;
  }
  if (draft.modules.length !== saved.modules.length) {
    return true;
  }
  return draft.modules.some((module, index) => module.raw !== saved.modules[index]?.raw);
}

/* ------------------------------------------------------------------ */
/* 模块编排（Wave 5 S5）：读 / 上移 / 下移 / 删除——全部纯函数           */
/* ------------------------------------------------------------------ */

/** 从 frontmatter 读模块数组：非数组或成员不是对象一律丢弃（编辑器不背坏数据）。 */
export function readModules(
  frontmatter: Readonly<Record<string, unknown>>,
): readonly PageModuleDraft[] {
  const modules = frontmatter['modules'];
  if (!Array.isArray(modules)) {
    return [];
  }
  const out: PageModuleDraft[] = [];
  for (const raw of modules) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      continue;
    }
    out.push(buildModuleDraft(raw as Record<string, unknown>));
  }
  return out;
}

function buildModuleDraft(raw: Readonly<Record<string, unknown>>): PageModuleDraft {
  const content = readModuleContent(raw);
  return { raw, display: moduleDisplay(content), content };
}

function readModuleContent(raw: Readonly<Record<string, unknown>>): PageModuleContent {
  const type = raw['type'];
  if (type === 'catalog') {
    const entries = raw['entries'];
    return {
      type: 'catalog',
      entries: Array.isArray(entries) ? entries.map(readCatalogEntry) : [],
    };
  }
  if (type === 'section') {
    return {
      type: 'section',
      title: stringOrEmpty(raw['title']),
      intro: stringMap(raw['intro']),
      source: readSource(raw['source']),
    };
  }
  if (type === 'gallery') {
    return {
      type: 'gallery',
      title: stringOrEmpty(raw['title']),
      source: readSource(raw['source']),
    };
  }
  // 不认识的类型不在三类闭集里：按原样保留（raw 不动），编辑器只读。
  return { type: 'unknown' };
}

function readCatalogEntry(value: unknown): CatalogEntryDraft {
  if (!isRecord(value)) {
    return emptyCatalogEntry();
  }
  const image = value['imageAssetId'];
  return {
    title: stringOrEmpty(value['title']),
    intro: stringOrEmpty(value['intro']),
    imageAssetId: typeof image === 'string' && image !== '' ? image : null,
    target: readTarget(value['target']),
    showCount: value['showCount'] === true,
  };
}

function readTarget(value: unknown): CatalogTargetDraft {
  if (!isRecord(value)) {
    return { kind: 'missing' };
  }
  if (value['kind'] === 'page') {
    const pageId = value['pageId'];
    return typeof pageId === 'string' && pageId !== ''
      ? { kind: 'page', pageId }
      : { kind: 'missing' };
  }
  if (value['kind'] === 'section') {
    const index = value['index'];
    return typeof index === 'number' && Number.isInteger(index)
      ? { kind: 'section', index }
      : { kind: 'missing' };
  }
  return { kind: 'missing' };
}

function readSource(value: unknown): GallerySourceDraft | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['mode'] === 'follow') {
    const collectionId = value['collectionId'];
    return typeof collectionId === 'string' && collectionId !== ''
      ? {
          mode: 'follow',
          collectionId,
          includeDescendants: value['includeDescendants'] === true,
        }
      : null;
  }
  if (value['mode'] === 'fixed') {
    const workIds = value['workIds'];
    return Array.isArray(workIds)
      ? {
          mode: 'fixed',
          workIds: workIds.filter(
            (workId): workId is string => typeof workId === 'string' && workId !== '',
          ),
        }
      : null;
  }
  return null;
}

function moduleDisplay(content: PageModuleContent): PageModuleDraft['display'] {
  if (content.type === 'catalog') {
    return {
      type: 'catalog',
      title: null,
      entryCount: content.entries.length,
      sourceKind: null,
    };
  }
  if (content.type === 'section' || content.type === 'gallery') {
    return {
      type: content.type,
      title: content.title,
      entryCount: content.source?.mode === 'fixed' ? content.source.workIds.length : null,
      sourceKind: content.source?.mode ?? null,
    };
  }
  return { type: 'unknown', title: null, entryCount: null, sourceKind: null };
}

function isGalleryLike(
  content: PageModuleContent,
): content is Extract<PageModuleContent, { type: 'section' | 'gallery' }> {
  return content.type === 'section' || content.type === 'gallery';
}

/** 用一个新 raw 重建目标模块（display/content 跟着重算），其它模块引用不变。 */
function replaceModule(
  modules: readonly PageModuleDraft[],
  index: number,
  raw: Readonly<Record<string, unknown>>,
): readonly PageModuleDraft[] {
  if (modules[index] === undefined) {
    return modules;
  }
  return modules.map((module, position) => (position === index ? buildModuleDraft(raw) : module));
}

/**
 * 上移（delta = -1）/ 下移（delta = +1）；越界原样返回（按钮在视图层已禁用，
 * 双保险）。Wave 12 S3 起委托 moveModuleTo（对外签名与行为不变）。
 */
export function moveModule(
  modules: readonly PageModuleDraft[],
  index: number,
  delta: -1 | 1,
): readonly PageModuleDraft[] {
  return moveModuleTo(modules, index, index + delta);
}

/** 删除第 index 个模块；越界原样返回。 */
export function removeModule(
  modules: readonly PageModuleDraft[],
  index: number,
): readonly PageModuleDraft[] {
  if (index < 0 || index >= modules.length) {
    return modules;
  }
  return modules
    .filter((_, position) => position !== index)
    .map((module) =>
      remapSectionTargets(module, (position) => (position > index ? position - 1 : position)),
    );
}

/* ------------------------------------------------------------------ */
/* 模块编排（Wave 12 S3）：新建 / 复制 / 任意位移——全部纯函数           */
/* ------------------------------------------------------------------ */

/** 可新建的模块类型（三类闭集，data-model.md §6.3；unknown 不可新建）。 */
export type NewModuleKind = 'catalog' | 'section' | 'gallery';

/**
 * 新建空模块的 raw（任务书 §2.5 表）：标题一律空串——会印在站上的文字只能由
 * 用户写（M09-R02），不代写「未命名板块」。导出给新建向导的配方套用（S10），
 * 两处共用同一份形状，不另写第二份。
 */
export function newEmptyModuleRaw(kind: NewModuleKind): Record<string, unknown> {
  return emptyModuleRaw(kind);
}

function emptyModuleRaw(kind: NewModuleKind): Record<string, unknown> {
  if (kind === 'catalog') {
    return { type: 'catalog', entries: [] };
  }
  if (kind === 'section') {
    return {
      type: 'section',
      title: '',
      intro: {},
      source: { mode: 'fixed', workIds: [] },
    };
  }
  return { type: 'gallery', title: '', source: { mode: 'fixed', workIds: [] } };
}

/**
 * 新建空模块插到 afterIndex 之后（null = 末尾）：插入点之后的 section 目标整体
 * +1（含既有 catalog 的新下标），新模块自己是 fresh raw、不与任何既有对象共享
 * 引用。afterIndex 越界原样返回原数组。
 */
export function insertModule(
  modules: readonly PageModuleDraft[],
  afterIndex: number | null,
  kind: NewModuleKind,
): readonly PageModuleDraft[] {
  if (afterIndex !== null && (afterIndex < 0 || afterIndex >= modules.length)) {
    return modules;
  }
  const insertAt = afterIndex === null ? modules.length : afterIndex + 1;
  const next = [...modules];
  next.splice(insertAt, 0, buildModuleDraft(emptyModuleRaw(kind)));
  return next.map((module) =>
    remapSectionTargets(module, (old) => (old >= insertAt ? old + 1 : old)),
  );
}

/* ------------------------------------------------------------------ */
/* S8 组装深度：组合块与重复标题（纯函数）                                */
/* ------------------------------------------------------------------ */

/** 「加一组」的组合（S8，只用三类模块的组合，不新增模块类型）。 */
export type ModuleGroupKind = 'heading-gallery' | 'narrative';

/** 组合块的成员类型序列：标题+图集 = 章节 + 展列；双段叙述 = 章节 + 章节。 */
const MODULE_GROUP_MEMBERS: Record<ModuleGroupKind, readonly NewModuleKind[]> = {
  'heading-gallery': ['section', 'gallery'],
  narrative: ['section', 'section'],
};

/**
 * 「加一组」（S8）：按组合把若干空模块一次插到 afterIndex 之后——标题一律空串
 * （M09-R02 不代写会印在站上的文字），成员全是 fresh raw。插入点之后的 section
 * 目标整体 +成员数（与单模块插入同一套重映射）。越界原样返回。
 */
export function insertModuleGroup(
  modules: readonly PageModuleDraft[],
  afterIndex: number | null,
  kind: ModuleGroupKind,
): readonly PageModuleDraft[] {
  if (afterIndex !== null && (afterIndex < 0 || afterIndex >= modules.length)) {
    return modules;
  }
  const insertAt = afterIndex === null ? modules.length : afterIndex + 1;
  const members = MODULE_GROUP_MEMBERS[kind].map((member) =>
    buildModuleDraft(emptyModuleRaw(member)),
  );
  const next = [...modules];
  next.splice(insertAt, 0, ...members);
  const offset = members.length;
  return next.map((module) =>
    remapSectionTargets(module, (old) => (old >= insertAt ? old + offset : old)),
  );
}

/**
 * 同标题模块的重复分组（S8，提示不阻断）：章节 / 展列里非空标题（trim 后）出现
 * 两次及以上的，按首次出现顺序回 { 标题, 下标列表 }。目录模块没有标题字段不参与；
 * 空标题（待填写）不算重复。
 */
export function duplicateTitleModules(
  modules: readonly PageModuleDraft[],
): readonly Readonly<{ title: string; indexes: readonly number[] }>[] {
  const byTitle = new Map<string, number[]>();
  for (let index = 0; index < modules.length; index += 1) {
    const content = modules[index]?.content;
    if (content?.type !== 'section' && content?.type !== 'gallery') {
      continue;
    }
    const title = content.title.trim();
    if (title === '') {
      continue;
    }
    const list = byTitle.get(title) ?? [];
    list.push(index);
    byTitle.set(title, list);
  }
  const out: { title: string; indexes: readonly number[] }[] = [];
  for (const [title, indexes] of byTitle) {
    if (indexes.length >= 2) {
      out.push({ title, indexes: [...indexes] });
    }
  }
  return out;
}

/**
 * 复制第 index 个模块并插到其后：raw 用 structuredClone 整体深拷贝（frontmatter
 * 是纯 JSON 数据），不改任何字段——拷贝体与原件不共享任何可变引用；插入后的
 * section 目标按新位置重映射，拷贝体自己的目录目标也与其它模块一视同仁地跟
 * 新位置走。越界原样返回原数组。
 */
export function duplicateModule(
  modules: readonly PageModuleDraft[],
  index: number,
): readonly PageModuleDraft[] {
  const source = modules[index];
  if (source === undefined) {
    return modules;
  }
  const insertAt = index + 1;
  const copy = buildModuleDraft(structuredClone(source.raw));
  const next = [...modules];
  next.splice(insertAt, 0, copy);
  return next.map((module) =>
    remapSectionTargets(module, (old) => (old >= insertAt ? old + 1 : old)),
  );
}

/**
 * 任意位移动（拖拽落点）：from 挪到 to，区间内其余模块整体补位。必须用旧→新
 * 下标映射表重写全页 catalog 的 section 目标——跨多位移动 ±1 会指错板块。
 * 越界或 from === to 原样返回原数组；未动的模块保持引用。
 */
export function moveModuleTo(
  modules: readonly PageModuleDraft[],
  from: number,
  to: number,
): readonly PageModuleDraft[] {
  if (from === to || from < 0 || from >= modules.length || to < 0 || to >= modules.length) {
    return modules;
  }
  const positionOf = (old: number): number => {
    if (old === from) {
      return to;
    }
    if (from < to) {
      return old > from && old <= to ? old - 1 : old;
    }
    return old >= to && old < from ? old + 1 : old;
  };
  const next = [...modules];
  const moved = next.splice(from, 1)[0];
  if (moved === undefined) {
    return modules;
  }
  next.splice(to, 0, moved);
  return next.map((module) => remapSectionTargets(module, positionOf));
}

/* ------------------------------------------------------------------ */
/* 模块字段编辑（Wave 9 S3：只改已有模块，不新增/删除模块类型）        */
/* ------------------------------------------------------------------ */

/** 改 section / gallery 的标题；catalog 没有该字段，原样返回。 */
export function updateModuleTitle(
  modules: readonly PageModuleDraft[],
  index: number,
  title: string,
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || !isGalleryLike(module.content)) {
    return modules;
  }
  if (module.content.title === title) {
    return modules;
  }
  return replaceModule(modules, index, { ...module.raw, title });
}

/** 改 section 的本地化 intro（写一条语言键，其它语言键保留）；gallery 没有 intro。 */
export function updateSectionIntro(
  modules: readonly PageModuleDraft[],
  index: number,
  locale: string,
  text: string,
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || module.content.type !== 'section') {
    return modules;
  }
  if (module.content.intro[locale] === text) {
    return modules;
  }
  return replaceModule(modules, index, {
    ...module.raw,
    intro: { ...module.content.intro, [locale]: text },
  });
}

/**
 * 切换取材方式：follow → fixed 保留当前展示结果（按合集展开，含后代与否照旧），
 * fixed → follow 取第一个合集（没有合集时不动）。
 */
export function switchSourceMode(
  modules: readonly PageModuleDraft[],
  index: number,
  mode: 'follow' | 'fixed',
  collections: readonly CollectionSummaryView[],
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || !isGalleryLike(module.content)) {
    return modules;
  }
  const current = module.content.source;
  if (current?.mode === mode) {
    return modules;
  }
  if (mode === 'follow') {
    const first = collections[0];
    if (first === undefined) {
      return modules;
    }
    return writeSource(modules, index, {
      mode: 'follow',
      collectionId: first.id,
      includeDescendants: true,
    });
  }
  const workIds =
    current?.mode === 'follow'
      ? expandCollectionWorkIds(collections, current.collectionId, current.includeDescendants)
      : [];
  return writeSource(modules, index, { mode: 'fixed', workIds });
}

/** 改 follow 取材的合集或「含后代」；仅在当前就是 follow 时生效。 */
export function updateFollowSource(
  modules: readonly PageModuleDraft[],
  index: number,
  patch: Readonly<{ collectionId?: string; includeDescendants?: boolean }>,
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || !isGalleryLike(module.content)) {
    return modules;
  }
  const current = module.content.source;
  if (current?.mode !== 'follow') {
    return modules;
  }
  const next: GallerySourceDraft = {
    mode: 'follow',
    collectionId: patch.collectionId ?? current.collectionId,
    includeDescendants: patch.includeDescendants ?? current.includeDescendants,
  };
  if (
    next.collectionId === current.collectionId &&
    next.includeDescendants === current.includeDescendants
  ) {
    return modules;
  }
  return writeSource(modules, index, next);
}

/** fixed 来源追加一件作品（已存在 / 空 id 原样返回）。 */
export function addFixedWork(
  modules: readonly PageModuleDraft[],
  index: number,
  workId: string,
): readonly PageModuleDraft[] {
  const current = fixedSourceOf(modules[index]);
  if (current === null || workId === '' || current.workIds.includes(workId)) {
    return modules;
  }
  return writeSource(modules, index, { mode: 'fixed', workIds: [...current.workIds, workId] });
}

/** fixed 来源移除第 position 件作品；越界原样返回。 */
export function removeFixedWork(
  modules: readonly PageModuleDraft[],
  index: number,
  position: number,
): readonly PageModuleDraft[] {
  const current = fixedSourceOf(modules[index]);
  if (current === null || position < 0 || position >= current.workIds.length) {
    return modules;
  }
  return writeSource(modules, index, {
    mode: 'fixed',
    workIds: current.workIds.filter((_, i) => i !== position),
  });
}

/** fixed 来源上移/下移第 position 件作品；越界原样返回。 */
export function moveFixedWork(
  modules: readonly PageModuleDraft[],
  index: number,
  position: number,
  delta: -1 | 1,
): readonly PageModuleDraft[] {
  const current = fixedSourceOf(modules[index]);
  const target = position + delta;
  if (
    current === null ||
    position < 0 ||
    position >= current.workIds.length ||
    target < 0 ||
    target >= current.workIds.length
  ) {
    return modules;
  }
  return moveFixedWorkTo(modules, index, position, target);
}

/**
 * fixed 来源任意位移（S4 拖拽落点）：from 挪到 to，区间内其余补位。作品列表是
 * 页面自己的数据（不跨模块引用），换位不牵连 section 目标。越界或原地原样返回。
 */
export function moveFixedWorkTo(
  modules: readonly PageModuleDraft[],
  index: number,
  from: number,
  to: number,
): readonly PageModuleDraft[] {
  const current = fixedSourceOf(modules[index]);
  if (
    current === null ||
    from === to ||
    from < 0 ||
    from >= current.workIds.length ||
    to < 0 ||
    to >= current.workIds.length
  ) {
    return modules;
  }
  const workIds = [...current.workIds];
  const [moved] = workIds.splice(from, 1);
  workIds.splice(to, 0, moved as string);
  return writeSource(modules, index, { mode: 'fixed', workIds });
}

/** 批量追加作品（S4 取材器 Drawer 确认）：逐个去重，与 addFixedWork 同口径。 */
export function addFixedWorks(
  modules: readonly PageModuleDraft[],
  index: number,
  workIds: readonly string[],
): readonly PageModuleDraft[] {
  let next = modules;
  for (const workId of workIds) {
    const added = addFixedWork(next, index, workId);
    if (added !== next) {
      next = added;
    }
  }
  return next;
}

/** 目录追加一条空条目（missing 目标，发布前需处理）。 */
export function addCatalogEntry(
  modules: readonly PageModuleDraft[],
  index: number,
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || module.content.type !== 'catalog') {
    return modules;
  }
  return writeCatalogEntries(modules, index, [...module.content.entries, emptyCatalogEntry()]);
}

/** 删除目录条目；越界原样返回。 */
export function removeCatalogEntry(
  modules: readonly PageModuleDraft[],
  moduleIndex: number,
  entryIndex: number,
): readonly PageModuleDraft[] {
  const module = modules[moduleIndex];
  if (
    module === undefined ||
    module.content.type !== 'catalog' ||
    entryIndex < 0 ||
    entryIndex >= module.content.entries.length
  ) {
    return modules;
  }
  return writeCatalogEntries(
    modules,
    moduleIndex,
    module.content.entries.filter((_, i) => i !== entryIndex),
  );
}

/** 上移/下移目录条目；越界原样返回。 */
export function moveCatalogEntry(
  modules: readonly PageModuleDraft[],
  moduleIndex: number,
  entryIndex: number,
  delta: -1 | 1,
): readonly PageModuleDraft[] {
  const module = modules[moduleIndex];
  const target = entryIndex + delta;
  if (
    module === undefined ||
    module.content.type !== 'catalog' ||
    entryIndex < 0 ||
    entryIndex >= module.content.entries.length ||
    target < 0 ||
    target >= module.content.entries.length
  ) {
    return modules;
  }
  return moveCatalogEntryTo(modules, moduleIndex, entryIndex, target);
}

/** 目录条目任意位移（S4 拖拽落点）：from 挪到 to，区间内其余补位。 */
export function moveCatalogEntryTo(
  modules: readonly PageModuleDraft[],
  moduleIndex: number,
  from: number,
  to: number,
): readonly PageModuleDraft[] {
  const module = modules[moduleIndex];
  if (
    module === undefined ||
    module.content.type !== 'catalog' ||
    from === to ||
    from < 0 ||
    from >= module.content.entries.length ||
    to < 0 ||
    to >= module.content.entries.length
  ) {
    return modules;
  }
  const entries = [...module.content.entries];
  const [moved] = entries.splice(from, 1);
  entries.splice(to, 0, moved as CatalogEntryDraft);
  return writeCatalogEntries(modules, moduleIndex, entries);
}

/** 改目录条目的部分字段；同值原样返回。 */
export function updateCatalogEntry(
  modules: readonly PageModuleDraft[],
  moduleIndex: number,
  entryIndex: number,
  patch: Partial<CatalogEntryDraft>,
): readonly PageModuleDraft[] {
  const module = modules[moduleIndex];
  if (module === undefined || module.content.type !== 'catalog') {
    return modules;
  }
  const current = module.content.entries[entryIndex];
  if (current === undefined) {
    return modules;
  }
  const next: CatalogEntryDraft = {
    title: patch.title ?? current.title,
    intro: patch.intro ?? current.intro,
    imageAssetId: patch.imageAssetId === undefined ? current.imageAssetId : patch.imageAssetId,
    target: patch.target ?? current.target,
    showCount: patch.showCount ?? current.showCount,
  };
  if (sameEntry(current, next)) {
    return modules;
  }
  return writeCatalogEntries(
    modules,
    moduleIndex,
    module.content.entries.map((entry, i) => (i === entryIndex ? next : entry)),
  );
}

/** 本页可选的章节目标（index = 本页模块下标）；只有 section 模块在选项里。 */
export function sectionTargetOptions(
  modules: readonly PageModuleDraft[],
): readonly Readonly<{ index: number; title: string }>[] {
  const out: { index: number; title: string }[] = [];
  for (let index = 0; index < modules.length; index += 1) {
    const content = modules[index]?.content;
    if (content?.type === 'section') {
      out.push({ index, title: content.title });
    }
  }
  return out;
}

/** section 目标是否仍落在本页的章节模块上（UI 用；PageSchema 只表达整数）。 */
export function isSectionTargetValid(modules: readonly PageModuleDraft[], index: number): boolean {
  return modules[index]?.content.type === 'section';
}

/** 是否存在失效的 section 目录目标（越界或指向非章节）：保存前必须重选。 */
export function hasInvalidSectionTarget(modules: readonly PageModuleDraft[]): boolean {
  return modules.some(
    (module) =>
      module.content.type === 'catalog' &&
      module.content.entries.some(
        (entry) =>
          entry.target.kind === 'section' && !isSectionTargetValid(modules, entry.target.index),
      ),
  );
}

/**
 * 按 follow 语义展开一个合集的作品（与 compose 的 `expandModule` 同序：先本
 * 合集 workIds，再按 collections 数组顺序递归子合集；去重、防环）。
 */
export function expandCollectionWorkIds(
  collections: readonly CollectionSummaryView[],
  collectionId: string,
  includeDescendants: boolean,
): readonly string[] {
  const byId = new Map(collections.map((collection) => [collection.id, collection] as const));
  const workIds: string[] = [];
  const visited = new Set<string>();
  const walk = (id: string, includeChildren: boolean): void => {
    if (visited.has(id)) {
      return;
    }
    visited.add(id);
    const collection = byId.get(id);
    if (collection === undefined) {
      return;
    }
    for (const workId of collection.workIds) {
      if (!workIds.includes(workId)) {
        workIds.push(workId);
      }
    }
    if (!includeChildren) {
      return;
    }
    for (const child of collections) {
      if (child.parentId === id) {
        walk(child.id, true);
      }
    }
  };
  walk(collectionId, includeDescendants);
  return workIds;
}

/**
 * 合集选择器的预览计数（S4）：选一个合集（含/不含后代）后回显
 * 「含 N 个合集 / M 个作品」。N = 展开覆盖的合集数（含自己；不含后代恒 1），
 * M = 展开后的去重作品数。合集不存在给零值（调用方显式回退到 id 回显）。
 */
export function collectionPreviewCounts(
  collections: readonly CollectionSummaryView[],
  collectionId: string,
  includeDescendants: boolean,
): Readonly<{ collectionCount: number; workCount: number }> {
  if (!collections.some((collection) => collection.id === collectionId)) {
    return { collectionCount: 0, workCount: 0 };
  }
  const workCount = expandCollectionWorkIds(collections, collectionId, includeDescendants).length;
  if (!includeDescendants) {
    return { collectionCount: 1, workCount };
  }
  const visited = new Set<string>([collectionId]);
  const queue = [collectionId];
  while (queue.length > 0) {
    const current = queue.pop() as string;
    for (const child of collections) {
      if (child.parentId === current && !visited.has(child.id)) {
        visited.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return { collectionCount: visited.size, workCount };
}

/** catalog 条目的 target 里被占用的素材 id 集合（素材选择器「已用于其他条目」标记）。 */
export function usedImageAssetIds(
  modules: readonly PageModuleDraft[],
  except?: Readonly<{ moduleIndex: number; entryIndex: number }>,
): ReadonlySet<string> {
  const used = new Set<string>();
  for (let moduleIndex = 0; moduleIndex < modules.length; moduleIndex += 1) {
    const content = modules[moduleIndex]?.content;
    if (content?.type !== 'catalog') {
      continue;
    }
    for (let entryIndex = 0; entryIndex < content.entries.length; entryIndex += 1) {
      const assetId = content.entries[entryIndex]?.imageAssetId;
      if (assetId === null || assetId === undefined) {
        continue;
      }
      if (
        except !== undefined &&
        except.moduleIndex === moduleIndex &&
        except.entryIndex === entryIndex
      ) {
        continue;
      }
      used.add(assetId);
    }
  }
  return used;
}

/* ------------------------------------------------------------------ */
/* 内部工具                                                           */
/* ------------------------------------------------------------------ */

function writeSource(
  modules: readonly PageModuleDraft[],
  index: number,
  source: GallerySourceDraft,
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || !isGalleryLike(module.content)) {
    return modules;
  }
  return replaceModule(modules, index, { ...module.raw, source: sourceToRaw(source) });
}

function writeCatalogEntries(
  modules: readonly PageModuleDraft[],
  index: number,
  entries: readonly CatalogEntryDraft[],
): readonly PageModuleDraft[] {
  const module = modules[index];
  if (module === undefined || module.content.type !== 'catalog') {
    return modules;
  }
  return replaceModule(modules, index, {
    ...module.raw,
    entries: entries.map(entryToRaw),
  });
}

/** section 目标是模块位置引用：编排换位后按位置映射改下标，目标模块才不变。 */
function remapSectionTargets(
  module: PageModuleDraft,
  mapIndex: (index: number) => number,
): PageModuleDraft {
  if (module.content.type !== 'catalog') {
    return module;
  }
  let changed = false;
  const entries = module.content.entries.map((entry) => {
    if (entry.target.kind !== 'section') {
      return entry;
    }
    const index = mapIndex(entry.target.index);
    if (index === entry.target.index) {
      return entry;
    }
    changed = true;
    const target: CatalogTargetDraft = { kind: 'section', index };
    return { ...entry, target };
  });
  return changed ? buildModuleDraft({ ...module.raw, entries: entries.map(entryToRaw) }) : module;
}

function fixedSourceOf(
  module: PageModuleDraft | undefined,
): Extract<GallerySourceDraft, { mode: 'fixed' }> | null {
  if (module === undefined || !isGalleryLike(module.content)) {
    return null;
  }
  const source = module.content.source;
  return source?.mode === 'fixed' ? source : null;
}

function sourceToRaw(source: GallerySourceDraft): Record<string, unknown> {
  return source.mode === 'follow'
    ? {
        mode: 'follow',
        collectionId: source.collectionId,
        includeDescendants: source.includeDescendants,
      }
    : { mode: 'fixed', workIds: [...source.workIds] };
}

function entryToRaw(entry: CatalogEntryDraft): Record<string, unknown> {
  return {
    title: entry.title,
    intro: entry.intro,
    imageAssetId: entry.imageAssetId,
    target:
      entry.target.kind === 'page'
        ? { kind: 'page', pageId: entry.target.pageId }
        : entry.target.kind === 'section'
          ? { kind: 'section', index: entry.target.index }
          : { kind: 'missing' },
    showCount: entry.showCount,
  };
}

function emptyCatalogEntry(): CatalogEntryDraft {
  return {
    title: '',
    intro: '',
    imageAssetId: null,
    target: { kind: 'missing' },
    showCount: false,
  };
}

function sameEntry(left: CatalogEntryDraft, right: CatalogEntryDraft): boolean {
  return (
    left.title === right.title &&
    left.intro === right.intro &&
    left.imageAssetId === right.imageAssetId &&
    left.showCount === right.showCount &&
    sameTarget(left.target, right.target)
  );
}

function sameTarget(left: CatalogTargetDraft, right: CatalogTargetDraft): boolean {
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === 'page' && right.kind === 'page') {
    return left.pageId === right.pageId;
  }
  if (left.kind === 'section' && right.kind === 'section') {
    return left.index === right.index;
  }
  return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') {
      result[key] = entry;
    }
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* S11 页内校验汇总：待处理项清单（纯函数，不阻断保存）                    */
/* ------------------------------------------------------------------ */

/** 待处理项的种类（任务书 §2.10 的页内内联校验口径）。 */
export type PagePendingKind =
  | 'pageTitle'
  | 'moduleTitle'
  | 'entryTitle'
  | 'entryTargetMissing'
  | 'sectionTargetInvalid'
  | 'followCollectionMissing';

/** 一条待处理项：`moduleIndex` 为 null 表示页面级（标题），其余按模块下标跳转。 */
export interface PagePendingItem {
  readonly kind: PagePendingKind;
  readonly moduleIndex: number | null;
}

/**
 * 本页的待处理项清单（页内汇总条的数据源，S11）：页面标题、章节/展列与目录
 * 条目的标题、目录条目的 missing 目标、失效的 section 目标、follow 的合集
 * 不存在。全部是「发布前值得处理」的提示，不阻断保存（诊断 code 仍由检查链
 * 事后报，这里零新增 code）。
 */
export function pagePendingItems(
  draft: PageDraft,
  collections: readonly CollectionSummaryView[],
): readonly PagePendingItem[] {
  const items: PagePendingItem[] = [];
  if (draft.title.trim() === '') {
    items.push({ kind: 'pageTitle', moduleIndex: null });
  }
  const knownCollections = new Set(collections.map((collection) => collection.id));
  for (let index = 0; index < draft.modules.length; index += 1) {
    const content = draft.modules[index]?.content;
    if (content === undefined || content.type === 'unknown') {
      continue;
    }
    if ((content.type === 'section' || content.type === 'gallery') && content.title.trim() === '') {
      items.push({ kind: 'moduleTitle', moduleIndex: index });
    }
    if (content.type === 'section' && content.source?.mode === 'follow') {
      if (!knownCollections.has(content.source.collectionId)) {
        items.push({ kind: 'followCollectionMissing', moduleIndex: index });
      }
    }
    if (content.type === 'gallery' && content.source?.mode === 'follow') {
      if (!knownCollections.has(content.source.collectionId)) {
        items.push({ kind: 'followCollectionMissing', moduleIndex: index });
      }
    }
    if (content.type !== 'catalog') {
      continue;
    }
    for (const entry of content.entries) {
      if (entry.title.trim() === '') {
        items.push({ kind: 'entryTitle', moduleIndex: index });
      }
      if (entry.target.kind === 'missing') {
        items.push({ kind: 'entryTargetMissing', moduleIndex: index });
      } else if (
        entry.target.kind === 'section' &&
        !isSectionTargetValid(draft.modules, entry.target.index)
      ) {
        items.push({ kind: 'sectionTargetInvalid', moduleIndex: index });
      }
    }
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* S7 页面结构与地址：父级选项与同级换位（纯函数）                        */
/* ------------------------------------------------------------------ */

/**
 * 页面树里 `rootId` 及其全部后代的 id 集合（S7 父级选择器排除自身与后代）。
 * 环在数据里不应存在；防御性 visited 语义由 Set 天然承担（重复访问无副作用）。
 */
export function pageSubtreeIds(
  pages: readonly { readonly id: string; readonly parentId: string | null }[],
  rootId: string,
): ReadonlySet<string> {
  const childrenOf = new Map<string, string[]>();
  for (const page of pages) {
    if (page.parentId === null) {
      continue;
    }
    const list = childrenOf.get(page.parentId) ?? [];
    list.push(page.id);
    childrenOf.set(page.parentId, list);
  }
  const out = new Set<string>();
  const walk = (id: string): void => {
    out.add(id);
    for (const child of childrenOf.get(id) ?? []) {
      walk(child);
    }
  };
  walk(rootId);
  return out;
}

/**
 * 同级上移（-1）/ 下移（+1）要发给结构路由的目标 order（S7）：与相邻兄弟互换
 * 位次，服务端按「补位 + 让位」完成整组轮转。已在边缘（没有相邻兄弟）给 null，
 * 调用方据此禁用按钮。同 order 并列时取按 id 排序的稳定次序，不猜用户意图。
 */
export function siblingSwapOrder(
  pages: readonly {
    readonly id: string;
    readonly parentId: string | null;
    readonly order: number;
  }[],
  pageId: string,
  delta: -1 | 1,
): number | null {
  const self = pages.find((page) => page.id === pageId);
  if (self === undefined) {
    return null;
  }
  const siblings = pages
    .filter((page) => page.parentId === self.parentId && page.id !== pageId)
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const position = siblings.filter((page) => page.order < self.order).length;
  const target = siblings[position + (delta === -1 ? -1 : 0)];
  return target === undefined ? null : target.order;
}

/* ------------------------------------------------------------------ */
/* S5 保存与预览循环：快捷键判断与保存失败 issue 定位（纯函数）            */
/* ------------------------------------------------------------------ */

/** Ctrl/Cmd+Enter 切预览模式（S5），排除 Alt / Shift 组合。 */
export function isPreviewShortcut(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}): boolean {
  return (
    (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === 'Enter'
  );
}

/**
 * 保存失败 schema issue 的 path → 输入框定位：能映射到界面控件的返回 CSS
 * 选择器，映射不到（复选框、整对象、未知路径）返回 null——只列在失败摘要里，
 * 不硬定位。path 是相对页面实体根的键路径（如 `modules.0.entries.1.target`）。
 */
export function issueAnchorSelector(path: string): string | null {
  const segments = path.split('.');
  if (segments[0] === 'title' && segments.length === 1) {
    return '#page-editor-title';
  }
  if (segments[0] === 'intro' && segments.length === 1) {
    return '#page-editor-intro';
  }
  if (segments[0] !== 'modules') {
    return null;
  }
  const moduleIndex = segments[1];
  const rest = segments.slice(2);
  if (moduleIndex === undefined || rest.length === 0) {
    return null;
  }
  if (rest[0] === 'title' && rest.length === 1) {
    return `[data-testid="module-${moduleIndex}-title"]`;
  }
  if (rest[0] === 'intro') {
    return `[data-testid^="module-${moduleIndex}-intro-"]`;
  }
  if (rest[0] === 'source') {
    return `[data-testid="module-${moduleIndex}-source-mode"]`;
  }
  if (rest[0] === 'entries') {
    const entryIndex = rest[1];
    const field = rest[2];
    if (entryIndex === undefined || field === undefined) {
      return null;
    }
    const prefix = `module-${moduleIndex}-entry-${entryIndex}`;
    if (field === 'title' || field === 'intro') {
      return `[data-testid="${prefix}-${field}"]`;
    }
    if (field === 'imageAssetId') {
      return `[data-testid="${prefix}-image-pick"]`;
    }
    if (field === 'target') {
      return `[data-testid="${prefix}-target-kind"]`;
    }
    if (field === 'showCount') {
      return `[data-testid="${prefix}-show-count"]`;
    }
  }
  return null;
}

/** issue path 指向的模块下标（`modules.N.…`）；页面级 path 给 null。 */
export function issueModuleIndex(path: string): number | null {
  const segments = path.split('.');
  if (segments[0] !== 'modules') {
    return null;
  }
  const index = Number(segments[1]);
  return Number.isInteger(index) && index >= 0 ? index : null;
}

/** 从 `project.addresses`（`Record<locale, Record<pageId, slug>>`）提取指定页面的按语言地址切片。 */
export function extractPageAddresses(
  addresses: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
  pageId: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (addresses === undefined) {
    return result;
  }
  for (const [locale, localeMap] of Object.entries(addresses)) {
    const slug = localeMap?.[pageId];
    if (slug !== undefined) {
      result[locale] = slug;
    }
  }
  return result;
}

export interface PageSaveSessionState {
  session: number;
  activeSaveToken: number;
  saving: boolean;
}

/** 发起一次页面保存并分配单调会话/令牌，防止跨页或并发重复提交。 */
export function beginPageSaveAttempt(
  guard: PageSaveSessionState,
): { readonly saveSession: number; readonly saveToken: number } | null {
  if (guard.saving) return null;
  guard.saving = true;
  guard.activeSaveToken += 1;
  return { saveSession: guard.session, saveToken: guard.activeSaveToken };
}

/** 切换页面时推进会话代次并失效所有旧在途保存令牌（即便快速 A→B→A 切回同页也不串台）。 */
export function advancePageSession(guard: PageSaveSessionState): void {
  guard.session += 1;
  guard.activeSaveToken += 1;
  guard.saving = false;
}

/** 仅当结束的保存仍是当前最新保存令牌时才释放互斥锁，防止旧页 finally 误解锁新页保存。 */
export function finishPageSaveAttempt(guard: PageSaveSessionState, saveToken: number): void {
  if (guard.activeSaveToken === saveToken) {
    guard.saving = false;
  }
}
