/**
 * 自托管空目录启动探测与首次网页自动化建站装配器。
 *
 * 与桌面版共享完全同一套 `@psb/skill-cli` `runInit` 内核：
 * - 允许自托管服务在空目录（或仅含 `.studio/`）启动，等待用户在 `/admin/` 初始化口令后
 *   通过向导或 `.tar.gz` 备份恢复填充站点；
 * - 在 `<root>/.studio/init-staging-*` 隔离执行 `runInit`（含真实 Git 首提交），校验通过后
 *   再原子移入项目根目录，杜绝半截骨架污染目标目录或覆盖 `.studio/` 凭证与会话。
 */

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { isProjectRoot, renameWithRetry } from '@psb/project-io';
import { runInit, type KernelDeps } from '@psb/skill-cli';

import { describeUnknownValue } from './chunk-store.js';
import {
  failureOf,
  ioFailure,
  usageFailureOf,
  type ServiceResult,
  type StudioService,
} from './state.js';
import type { EventHub } from './tasks.js';
import type { ServerSiteInitPayload, ServerSiteInitRequest } from './types.js';

export const ALLOWED_SERVER_SITE_TEMPLATES = [
  'swiss-editorial-portfolio',
  'soft-minimal-gallery',
  'darkroom-narrative',
  'swiss-exhibition-chronicle',
  'soft-minimal-monograph',
  'blank',
] as const;

export const ALLOWED_SERVER_SITE_TEMPLATE_SET: ReadonlySet<string> = new Set(
  ALLOWED_SERVER_SITE_TEMPLATES,
);

export const DEFAULT_PROJECT_GITIGNORE = [
  '# 由 psb init 生成（project-layout.md §10）',
  '.lock',
  '.txn/',
  '.drafts/',
  '.studio/',
  '.trash/',
  'dist/',
  'exports/',
  'checks/',
  'assets/originals/',
  'assets/public/',
  '',
].join('\n');

export const DEFAULT_PROJECT_GITATTRIBUTES = [
  '# 由 psb init 生成（project-layout.md §10）',
  '* text=auto eol=lf',
  '*.jpg binary',
  '*.jpeg binary',
  '*.png binary',
  '*.webp binary',
  '*.tif binary',
  '*.tiff binary',
  '*.heic binary',
  '*.heif binary',
  '*.dng binary',
  '*.cr2 binary',
  '*.cr3 binary',
  '*.nef binary',
  '*.arw binary',
  '*.raf binary',
  '*.orf binary',
  '*.rw2 binary',
  '',
].join('\n');

export type ServerProjectDirState = 'project' | 'empty' | 'non-empty' | 'file';

/**
 * 串行化建站初始化与备份恢复的进程内互斥锁，防止并发请求同时写盘交错。
 */
export class ServerLifecycleMutex {
  private chain: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

function graphemeLength(text: string): number {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
  let count = 0;
  for (const _seg of segmenter.segment(text)) {
    count += 1;
  }
  return count;
}

/**
 * 探测自托管项目根目录形态：
 * - `'project'`：已包含合法 `project.json`；
 * - `'empty'`：目录尚不存在、全空、或仅含 `.studio` 子目录；
 * - `'file'`：路径存在但不是目录；
 * - `'non-empty'`：目录存在且包含 `.studio` 之外的未知文件/目录，尚无 `project.json`。
 */
export async function inspectServerProjectDir(root: string): Promise<ServerProjectDirState> {
  let info;
  try {
    info = await lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 'empty';
    }
    throw error;
  }
  if (!info.isDirectory()) {
    return 'file';
  }
  if (await isProjectRoot(root)) {
    return 'project';
  }
  const entries = await readdir(root);
  if (entries.every((name) => name === '.studio')) {
    return 'empty';
  }
  return 'non-empty';
}

export function parseServerSiteInitRequest(
  rawInput: unknown,
): ServiceResult<Required<ServerSiteInitRequest>> {
  if (typeof rawInput !== 'object' || rawInput === null || Array.isArray(rawInput)) {
    return usageFailureOf(
      'siteInit',
      '{ name, author?, siteTemplate? }',
      describeUnknownValue(rawInput),
    );
  }
  const rec = rawInput as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key !== 'name' && key !== 'author' && key !== 'siteTemplate') {
      return usageFailureOf('siteInit', '{ name, author?, siteTemplate? }', key);
    }
  }

  const rawName = rec['name'];
  if (typeof rawName !== 'string') {
    return usageFailureOf('name', '1-40 字素的非空站点名称', describeUnknownValue(rawName));
  }
  const trimmedName = rawName.trim();
  const nameLen = graphemeLength(trimmedName);
  if (nameLen === 0 || nameLen > 40 || trimmedName.endsWith('.')) {
    return usageFailureOf('name', '1-40 字素的非空站点名称（不以句点结尾）', rawName);
  }

  const rawAuthor = rec['author'];
  let author = '';
  if (rawAuthor !== undefined) {
    if (typeof rawAuthor !== 'string' || graphemeLength(rawAuthor.trim()) > 40) {
      return usageFailureOf('author', '0-40 字素的作者署名', describeUnknownValue(rawAuthor));
    }
    author = rawAuthor.trim();
  }

  const rawTemplate = rec['siteTemplate'];
  const siteTemplate = rawTemplate === undefined ? 'swiss-editorial-portfolio' : rawTemplate;
  if (typeof siteTemplate !== 'string' || !ALLOWED_SERVER_SITE_TEMPLATE_SET.has(siteTemplate)) {
    return usageFailureOf(
      'siteTemplate',
      ALLOWED_SERVER_SITE_TEMPLATES.join(' | '),
      describeUnknownValue(siteTemplate),
    );
  }

  return {
    ok: true,
    value: {
      name: trimmedName,
      author,
      siteTemplate,
    },
  };
}

export async function initServerProject(options: {
  readonly root: string;
  readonly input: unknown;
  readonly service: StudioService;
  readonly hub: EventHub;
  readonly mutex: ServerLifecycleMutex;
  readonly kernelDepsOverride?: KernelDeps;
  readonly beforeMove?: () => Promise<void>;
}): Promise<ServiceResult<ServerSiteInitPayload>> {
  const parsed = parseServerSiteInitRequest(options.input);
  if (!parsed.ok) {
    return parsed;
  }

  return options.mutex.run(async () => {
    if (options.service.runningTaskKind !== null) {
      return failureOf({ errorKind: 'locked', lock: null, lockReadable: false });
    }

    let dirState: ServerProjectDirState;
    try {
      dirState = await inspectServerProjectDir(options.root);
    } catch (error) {
      return ioFailure(error);
    }
    if (dirState === 'project' || options.service.root !== null) {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'project-already-initialized', path: options.root },
      });
    }
    if (dirState !== 'empty') {
      return failureOf({
        errorKind: 'precondition',
        precondition: { reason: 'target-not-empty', path: options.root },
      });
    }

    const studioDir = join(options.root, '.studio');
    await mkdir(studioDir, { recursive: true });
    const stagingRoot = join(studioDir, `init-staging-${randomBytes(6).toString('hex')}`);

    try {
      const baseDeps = options.kernelDepsOverride ?? options.service.kernelDeps;
      const outcome = await runInit(
        {
          cwd: stagingRoot,
          deps: {
            ...baseDeps,
            cwd: stagingRoot,
          },
          json: true,
        },
        {
          global: {
            root: stagingRoot,
            waitSeconds: 0,
            noCommit: false,
            quiet: true,
          },
          init: {
            name: parsed.value.name,
            author: parsed.value.author,
            sourceLocale: 'zh',
            locales: ['zh'],
            preset: 'editorial-black',
            siteTemplate: parsed.value.siteTemplate,
          },
        },
      );

      if (outcome.kind !== 'none') {
        return outcome.failure !== undefined
          ? failureOf(outcome.failure)
          : ioFailure(new Error(`init failed: ${outcome.kind}`));
      }

      const value = outcome.value as { readonly created?: readonly string[] } | undefined;
      const createdCount = Array.isArray(value?.created) ? value.created.length : 0;

      if (options.beforeMove !== undefined) {
        try {
          await options.beforeMove();
        } catch (error) {
          return ioFailure(error);
        }
      }

      const entries = (await readdir(stagingRoot)).filter(
        (name) => name !== '.studio' && name !== '.lock',
      );
      // 尽量把 `.git` 放到最后移入，降低 Windows 瞬间文件句柄未释放概率。
      entries.sort((a, b) => (a === '.git' ? 1 : b === '.git' ? -1 : a.localeCompare(b, 'en')));

      const movedNames: string[] = [];
      try {
        for (const entry of entries) {
          await renameWithRetry(join(stagingRoot, entry), join(options.root, entry));
          movedNames.push(entry);
        }
        const opened = await options.service.open(options.root);
        if (!opened.ok) {
          for (const moved of movedNames) {
            await rm(join(options.root, moved), { recursive: true, force: true }).catch(
              () => undefined,
            );
          }
          return opened;
        }
      } catch (error) {
        for (const moved of movedNames) {
          await rm(join(options.root, moved), { recursive: true, force: true }).catch(
            () => undefined,
          );
        }
        return ioFailure(error);
      }

      options.service.bumpRevision();
      options.hub.broadcast({ type: 'file.changed', path: 'project.json' });
      return {
        ok: true,
        value: {
          root: options.root,
          siteName: parsed.value.name,
          siteTemplate: parsed.value.siteTemplate,
          createdCount,
        },
      };
    } finally {
      await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}
