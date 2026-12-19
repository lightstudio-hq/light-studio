/**
 * `psb link set` 的四种模式（ADR-0037 §2.3 ⑦⑧⑨⑩）。
 *
 * 共同点：写入命令（取锁 + 一次提交）、参数零文本、复用 `@psb/project-io` 的写路径
 * （`project.json` 走 `readProject` / `writeProject`，页面文件走 frontmatter 原样改写，
 * `collections.json` 走 `writeTextAtomic` + `canonicalJson`——与删除/撤下同一套底座）。
 *
 * 各模式语义：
 * - `--work`：**挪**成员关系——从原所属合集移出、挪入目标合集（before/after 成员表对照）；
 * - `--collection`：换父；**省略 `--parent` = parentId: null，提到最外层**。非法父与
 *   成环（含自己）按 D-136 口径 `invalid-parent` / `parent-cycle`（precondition、退出码 2）；
 * - `--nav`：设导航槽。槽从 1 起，上限 = 现有导航项数 + 1（越界 usage）。目标下标已有
 *   其他导航项、或该页已在导航中 → `nav-slot-occupied`（precondition、退出码 2，
 *   ADR-0037 §2.4.3 注记：本批禁新增诊断 code，故不走退出码 1）；
 * - `--page`：换该页**带 source 的模块**（gallery / section）的取材与顺序。`--modules`
 *   文件是 JSON 数组，每项**只含 `source`**，数组顺序即条目顺序；目录项（catalog）没有
 *   source 可换，不在文件里，位置不动（手记已记该口径待契约实现轮并入 §5 后复核）。
 */

import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import { GallerySourceSchema, type GallerySource } from '@psb/core-schema';
import {
  canonicalJson,
  collectionsFilePath,
  isProjectRoot,
  pagesDirPath,
  readFrontMatter,
  readFrontMatterBody,
  readProject,
  readProjectDocument,
  readSchemaVersion,
  writeFrontMatter,
  writeProject,
  writeProjectV2,
  writeTextAtomic,
} from '@psb/project-io';

import type { GlobalArgs, LinkSetArgs } from '../args.js';
import { preconditionError, usageError, versionError, type CliFailure } from '../errors.js';
import { withWriteLock } from '../lock.js';
import { loadBlockContent, loadLayers, readBlockProject, versionGate } from '../project.js';
import { cliSourceWriteGate, commitChanges } from './content-shared.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

export async function runLinkSet(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly link: LinkSetArgs },
): Promise<CommandOutcome> {
  const root = input.global.root;
  const found = await readSchemaVersion(root);
  if (found !== null && found > 2) {
    return failed(versionError({ found, supported: 2 }));
  }
  if (!(await isProjectRoot(root))) {
    return failed(preconditionError('not-a-project', root));
  }

  let isV2 = false;
  if (found === 2) {
    const project = await readBlockProject(root);
    if (!project.ok) {
      return failed(project.failure);
    }
    isV2 = true;
  } else {
    const gate = await versionGate(root);
    if (gate !== null) {
      return failed(gate);
    }
  }

  if (isV2 && input.link.mode === 'page') {
    return failed(
      usageError({
        arg: '--page',
        expected:
          '仅支持 v1 页面 modules；v2 块站点请改用 psb content update 或 psb_update_page_blocks',
        received: `${input.link.page ?? '--page'} (schemaVersion=2)`,
      }),
    );
  }

  const locked = await withWriteLock(
    root,
    {
      appVersion: ctx.deps.appVersion,
      ...(input.global.session === undefined ? {} : { sessionId: input.global.session }),
    },
    {
      waitSeconds: input.global.waitSeconds,
      ...(isV2 ? { purpose: 'block-project' as const } : {}),
    },
    async () => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { failure: sourceGate };
      }
      const loaded = isV2 ? await loadBlockContent(root) : await loadLayers(root);
      if (!loaded.ok) {
        return { failure: loaded.failure };
      }
      switch (input.link.mode) {
        case 'work':
          return linkWork(root, input, loaded.value);
        case 'collection':
          return linkCollection(root, input, loaded.value.collections);
        case 'nav':
          return linkNav(root, input, loaded.value.pages, isV2);
        case 'page':
          return linkPage(ctx, root, input);
      }
    },
  );

  if (!locked.ok) {
    return failed(locked.failure);
  }
  return 'failure' in locked.value ? failed(locked.value.failure) : succeeded(locked.value.value);
}

/** ⑦ 挪成员关系：从所有原所属合集移出、挪入目标合集；只在真有变化时改盘。 */
async function linkWork(
  root: string,
  input: { readonly global: GlobalArgs; readonly link: LinkSetArgs },
  layers: {
    readonly collections: readonly { readonly id: string; readonly workIds: readonly string[] }[];
    readonly works: readonly { readonly id: string }[];
  },
): Promise<{ readonly value: unknown } | { readonly failure: CliFailure }> {
  const workId = input.link.work ?? '';
  const targetId = input.link.collection ?? '';
  if (!layers.collections.some((entry) => entry.id === targetId)) {
    return { failure: preconditionError('not-found', 'content/collections.json') };
  }
  // 作品存在性以 loadLayers 的 schema 通过集为准（坏文件不在其中，等同不存在）。
  if (!layers.works.some((work) => work.id === workId)) {
    return { failure: preconditionError('not-found', `content/works/${workId}.md`) };
  }
  const before = layers.collections
    .filter((entry) => entry.workIds.includes(workId))
    .map((entry) => entry.id);

  if (before.length !== 1 || before[0] !== targetId) {
    try {
      const file = collectionsFilePath(root);
      const raw = await readRawCollectionsOrThrow(file);
      const next = raw.map((entry) => {
        if (typeof entry['id'] !== 'string') {
          return entry;
        }
        const ids = Array.isArray(entry['workIds']) ? (entry['workIds'] as string[]) : [];
        if (entry['id'] === targetId && !ids.includes(workId)) {
          return { ...entry, workIds: [...ids, workId] };
        }
        if (entry['id'] !== targetId && ids.includes(workId)) {
          return { ...entry, workIds: ids.filter((id) => id !== workId) };
        }
        return entry;
      });
      await writeTextAtomic(file, canonicalJson(next));
    } catch (error) {
      return { failure: ioFailure(error) };
    }
  }

  const committed = await commitChanges({
    root,
    command: 'link set',
    summary: workId,
    details: { mode: 'work', from: before.join(','), to: targetId },
    paths: ['content/collections.json'],
    noCommit: input.global.noCommit,
  });
  if (!committed.ok) {
    return { failure: committed.failure };
  }
  return {
    value: {
      before: { collectionIds: before },
      after: { collectionIds: [targetId] },
      ...(committed.commitId === null ? {} : { commit: committed.commitId }),
    },
  };
}

/** ⑧ 换父；省略 --parent = 提到最外层。非法父 / 成环（含自己）拒绝（D-136 口径）。 */
async function linkCollection(
  root: string,
  input: { readonly global: GlobalArgs; readonly link: LinkSetArgs },
  collections: readonly { readonly id: string; readonly parentId: string | null }[],
): Promise<{ readonly value: unknown } | { readonly failure: CliFailure }> {
  const collectionId = input.link.collection ?? '';
  const parentArg = input.link.parent;
  const target = collections.find((entry) => entry.id === collectionId);
  if (target === undefined) {
    return { failure: preconditionError('not-found', 'content/collections.json') };
  }

  let parentId: string | null = null;
  if (parentArg !== undefined) {
    parentId = parentArg;
    if (parentArg === collectionId) {
      return { failure: preconditionError('parent-cycle', 'content/collections.json') };
    }
    if (!collections.some((entry) => entry.id === parentArg)) {
      return { failure: preconditionError('invalid-parent', 'content/collections.json') };
    }
    // 父不能是自己的后代：沿新父向上走，撞见自己即成环。
    let cursor: string | null = parentArg;
    while (cursor !== null) {
      const entry = collections.find((item) => item.id === cursor);
      if (entry === undefined) {
        break;
      }
      if (entry.id === collectionId) {
        return { failure: preconditionError('parent-cycle', 'content/collections.json') };
      }
      cursor = entry.parentId;
    }
  }

  if (target.parentId !== parentId) {
    try {
      const file = collectionsFilePath(root);
      const raw = await readRawCollectionsOrThrow(file);
      const next = raw.map((entry) =>
        entry['id'] === collectionId ? { ...entry, parentId } : entry,
      );
      await writeTextAtomic(file, canonicalJson(next));
    } catch (error) {
      return { failure: ioFailure(error) };
    }
  }

  const committed = await commitChanges({
    root,
    command: 'link set',
    summary: collectionId,
    details: {
      mode: 'collection',
      from: target.parentId ?? '',
      to: parentId ?? '',
    },
    paths: ['content/collections.json'],
    noCommit: input.global.noCommit,
  });
  if (!committed.ok) {
    return { failure: committed.failure };
  }
  return {
    value: {
      before: { collectionId, parentId: target.parentId },
      after: { collectionId, parentId },
      ...(committed.commitId === null ? {} : { commit: committed.commitId }),
    },
  };
}

/**
 * ⑨ 设导航槽：数组位置即槽位（渲染层不排序，`order` 字段只作展示）。
 * 新条目的 label 留空（`{}`）——零文本铁律禁止 CLI 造导航文案；导航标签要改名得改
 * `project.json` 文件本体（手记已记：渲染层无「回退到页面标题」的兜底，待拍板）。
 */
async function linkNav(
  root: string,
  input: { readonly global: GlobalArgs; readonly link: LinkSetArgs },
  pages: readonly { readonly id: string }[],
  isV2: boolean,
): Promise<{ readonly value: unknown } | { readonly failure: CliFailure }> {
  const pageId = input.link.page ?? '';
  const slot = input.link.slot ?? 0;

  // 页面存在性以 loadLayers 的 schema 通过集为准（坏文件不在其中，等同不存在）。
  if (!pages.some((page) => page.id === pageId)) {
    return { failure: preconditionError('not-found', `content/pages/${pageId}.md`) };
  }

  let navigation: readonly {
    readonly pageId: string;
    readonly label: Partial<Record<string, string>>;
    readonly order: number;
  }[];
  let writeUpdatedNav: (
    updated: { pageId: string; label: Partial<Record<string, string>>; order: number }[],
  ) => Promise<void>;

  if (isV2) {
    const projectResult = await readProjectDocument(root).catch(() => null);
    if (projectResult === null || !projectResult.ok || projectResult.value.kind !== 'v2') {
      return { failure: schemaErrorFor('project.json') };
    }
    const projectV2 = projectResult.value.value;
    navigation = projectV2.navigation;
    writeUpdatedNav = (updated) => writeProjectV2(root, { ...projectV2, navigation: updated });
  } else {
    const projectResult = await readProject(root);
    if (!projectResult.ok) {
      return {
        failure: schemaErrorFor('project.json'),
      };
    }
    const project = projectResult.value;
    navigation = project.navigation;
    writeUpdatedNav = (updated) => writeProject(root, { ...project, navigation: updated });
  }

  // 上限 = 现有导航项数 + 1（ADR-0037 ⑨）；越界是 usage。
  if (slot > navigation.length + 1) {
    return {
      failure: usageError({
        arg: '--slot',
        expected: `1–${navigation.length + 1}（现有导航项数 + 1）`,
        received: String(slot),
      }),
    };
  }
  // 冲突：该页已在导航中，或目标下标已有其他导航项 → nav-slot-occupied（退出码 2）。
  if (navigation.some((item) => item.pageId === pageId)) {
    return { failure: preconditionError('nav-slot-occupied', 'project.json') };
  }
  if (navigation[slot - 1] !== undefined) {
    return { failure: preconditionError('nav-slot-occupied', 'project.json') };
  }

  const before = navigation.map((item) => item.pageId);
  const updated = [...navigation];
  updated.splice(slot - 1, 0, { pageId, label: {}, order: slot - 1 });
  try {
    await writeUpdatedNav(updated);
  } catch (error) {
    return { failure: ioFailure(error) };
  }

  const committed = await commitChanges({
    root,
    command: 'link set',
    summary: pageId,
    details: { mode: 'nav', slot: String(slot) },
    paths: ['project.json'],
    noCommit: input.global.noCommit,
  });
  if (!committed.ok) {
    return { failure: committed.failure };
  }
  return {
    value: {
      before: { pageIds: before },
      after: { pageIds: updated.map((item) => item.pageId) },
      ...(committed.commitId === null ? {} : { commit: committed.commitId }),
    },
  };
}

/**
 * ⑩ 换带 source 模块的取材与顺序。`--modules` 文件每项只含 `source` 键（出现其他键
 * 即 usage），数组顺序对应页面里 gallery/section 模块的当前顺序，逐项替换 `source`。
 */
async function linkPage(
  ctx: CommandContext,
  root: string,
  input: { readonly global: GlobalArgs; readonly link: LinkSetArgs },
): Promise<{ readonly value: unknown } | { readonly failure: CliFailure }> {
  const pageId = input.link.page ?? '';
  const modulesFile = input.link.modules ?? '';
  const absolute = isAbsolute(modulesFile) ? modulesFile : resolve(ctx.cwd, modulesFile);

  const pagePath = join(pagesDirPath(root), `${pageId}.md`);
  let text: string;
  try {
    text = await readFile(pagePath, 'utf8');
  } catch {
    return { failure: preconditionError('not-found', `content/pages/${pageId}.md`) };
  }
  const front = readFrontMatter(text);
  if (typeof front !== 'object' || front === null || Array.isArray(front)) {
    return { failure: schemaErrorFor(`content/pages/${pageId}.md`) };
  }
  const frontMap = front as Record<string, unknown>;
  // 显式 unknown[]：Array.isArray 会把 unknown 收窄成 any[]，后面的模块改写要靠它挡住。
  const modules: unknown[] = Array.isArray(frontMap['modules'])
    ? (frontMap['modules'] as unknown[])
    : [];

  let fileRaw: unknown;
  try {
    fileRaw = JSON.parse((await readFile(absolute, 'utf8')).replace(/^\uFEFF/u, ''));
  } catch {
    return {
      failure: usageError({
        arg: '--modules',
        expected: '存在且可读的 JSON 数组文件',
        received: modulesFile,
      }),
    };
  }
  if (!Array.isArray(fileRaw)) {
    return {
      failure: usageError({ arg: '--modules', expected: 'JSON 数组', received: modulesFile }),
    };
  }
  const sources: GallerySource[] = [];
  for (const item of fileRaw) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return {
        failure: usageError({
          arg: '--modules',
          expected: '每项是对象且只含 source',
          received: '',
        }),
      };
    }
    const keys = Object.keys(item as Record<string, unknown>);
    if (keys.length !== 1 || keys[0] !== 'source') {
      return {
        failure: usageError({
          arg: '--modules',
          expected: '每项只含 source（出现其他键即拒绝，ADR-0037 ⑩）',
          received: keys.join(','),
        }),
      };
    }
    const parsed = GallerySourceSchema.safeParse((item as Record<string, unknown>)['source']);
    if (!parsed.success) {
      return {
        failure: usageError({
          arg: '--modules',
          expected:
            "source 是 { mode: 'follow', collectionId, includeDescendants } 或 { mode: 'fixed', workIds }",
          received: JSON.stringify((item as Record<string, unknown>)['source']),
        }),
      };
    }
    sources.push(parsed.data);
  }

  // 目标 = 页面里带 source 的模块（gallery / section），目录项（catalog）没有 source。
  const targetIndexes = modules
    .map((module, index) =>
      typeof module === 'object' &&
      module !== null &&
      (module as Record<string, unknown>)['type'] !== 'catalog'
        ? index
        : -1,
    )
    .filter((index) => index >= 0);
  if (sources.length !== targetIndexes.length) {
    return {
      failure: usageError({
        arg: '--modules',
        expected: `数组长度 = 该页带 source 的模块数（${targetIndexes.length}）`,
        received: String(sources.length),
      }),
    };
  }

  const before = targetIndexes.map((index) => sourceOf(modules[index]));
  const nextModules = [...modules];
  targetIndexes.forEach((moduleIndex, position) => {
    const source = sources[position];
    if (source !== undefined) {
      const module = nextModules[moduleIndex];
      if (typeof module === 'object' && module !== null) {
        nextModules[moduleIndex] = { ...(module as Record<string, unknown>), source };
      }
    }
  });

  try {
    await writeTextAtomic(
      pagePath,
      writeFrontMatter({ ...frontMap, modules: nextModules }, readFrontMatterBody(text)),
    );
  } catch (error) {
    return { failure: ioFailure(error) };
  }

  const committed = await commitChanges({
    root,
    command: 'link set',
    summary: pageId,
    details: { mode: 'page' },
    paths: [`content/pages/${pageId}.md`],
    noCommit: input.global.noCommit,
  });
  if (!committed.ok) {
    return { failure: committed.failure };
  }
  return {
    value: {
      before: before,
      after: targetIndexes.map((index) => {
        const module = nextModules[index];
        return sourceOf(module);
      }),
      ...(committed.commitId === null ? {} : { commit: committed.commitId }),
    },
  };
}

/** 模块的取材对照条目（type + source 的浅拷贝）。 */
function sourceOf(module: unknown): Record<string, unknown> {
  if (typeof module !== 'object' || module === null) {
    return {};
  }
  const map = module as Record<string, unknown>;
  return { type: map['type'], source: map['source'] };
}

/** 读 `collections.json` 原始条目；损坏或非数组按 schema 问题（退出码 2）上抛。 */
async function readRawCollectionsOrThrow(file: string): Promise<Record<string, unknown>[]> {
  const parsed: unknown = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/u, ''));
  if (!Array.isArray(parsed)) {
    throw new Error('collections.json is not an array');
  }
  return parsed.filter(
    (entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null,
  );
}

function ioFailure(error: unknown): CliFailure {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOSPC') {
    return { errorKind: 'env', params: { reason: 'disk-full' } };
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return { errorKind: 'env', params: { reason: 'permission-denied' } };
  }
  return {
    errorKind: 'env',
    params: {
      reason: 'io-error',
      ...(error instanceof Error ? { stderrTail: error.message } : {}),
    },
  };
}

function schemaErrorFor(sourceFile: string): CliFailure {
  return {
    errorKind: 'schema',
    issues: [
      {
        path: sourceFile,
        expected: '符合 docs/specs/data-model.md 的字段形状',
        received: '无法解析或形状不符',
        sourceFile,
      },
    ],
  };
}
