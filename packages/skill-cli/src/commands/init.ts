/**
 * `psb init` —— 建一个能立刻被其它命令打开的项目（`docs/specs/skill-commands.md` §5.1）。
 *
 * 几条硬规则在这里落地：
 * 1. 顺序是「版本门 → 取锁 → 写」（§4.2），所以 init 专用版本门在 `withWriteLock` **之前**
 *    单独跑：`withWriteLock` 遇到版本过高只能造出 found/supported 都是 NaN 的失败，
 *    真正带数字的版本错误必须由这里给出（F1-01：init 写 v2，旧写链仍由 `versionGate` 守 1）；
 * 2. 幂等（§6）：`project.json` 已存在且逐字节等价时直接 `noop`，不重跑 `git init`、
 *    不产生空 commit，也绝不重写任何文件；
 * 3. 目录骨架的创建权归 `@psb/project-io` 的 `ensureProjectLayout`（`project-layout.md` §2
 *    的唯一投影），本文件只在它之上补 `.gitignore` / `.gitattributes` 与素材索引；
 * 4. `git init` **总是**跑（§5.1：`--no-commit` 只跳过首次 commit），提交信息过
 *    `formatCommitMessage` / `gitCommit` 自带的 `assertCommitMessage`（§7：无时间戳、无随机串）。
 */

import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { inflateSync } from 'node:zlib';

import {
  AssetSchema,
  CollectionSchema,
  type Collection,
  PageV2Schema,
  ProjectV2Schema,
  type Asset,
  type PageV2,
  type ProjectV2,
} from '@psb/core-schema';
import {
  APP_GIT_IDENTITY,
  formatCommitMessage,
  gitCreateInitialCommit,
  gitInit,
  gitStatus,
  runGit,
  type ExpectedBlob,
  type InitialCommitResult,
} from '@psb/git-service';
import { resolveLocale, type Locale } from '@psb/i18n';
import { extractAmbientColors, readImageMeta, sha256File } from '@psb/media';
import {
  LOCK_FILE_NAME,
  PROJECT_FILE_NAME,
  PROJECT_LAYOUT,
  canonicalJson,
  collectionsFilePath,
  ensureProjectLayout,
  pagesDirPath,
  readSchemaVersion,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '@psb/project-io';

import type { GlobalArgs, InitArgs } from '../args.js';
import {
  envError,
  internalError,
  preconditionError,
  schemaError,
  versionError,
  type CliFailure,
} from '../errors.js';
import { withWriteLock } from '../lock.js';
import { assembleSiteTemplate } from '../site-templates.js';
import { SHARED_VERSION_JSON, SKILL_FILES } from '../skills.generated.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

/** 骨架顶层文件名（`project-layout.md` §2）。 */
const GITIGNORE_FILE_NAME = '.gitignore';
const GITATTRIBUTES_FILE_NAME = '.gitattributes';
const AGENTS_FILE_NAME = 'AGENTS.md';
/** 素材索引（`content/assets.json`，裸 JSON 数组；`data-model.md` §4）。 */
const ASSETS_FILE_NAME = 'assets.json';

/**
 * 站点根目录出厂 `AGENTS.md`（ADR-0114）。
 *
 * 严格只写相对路径命令（如 `psb check --root .`），绝不写死本机绝对路径；
 * 约定协作锁、安全把关分级、`assets/originals/` 只读红线与零 GPS/零密钥纪律。
 */
const SITE_ROOT_AGENTS_MD = [
  '# AGENTS.md',
  '',
  'This is a **Light Studio** (`schemaVersion: 2`) photography site project.',
  '',
  '## 1. Read First',
  '',
  '1. Read `.agents/skills/psb-site/SKILL.md` (or `.agents/skills/psb-site/SKILL.en.md`) before touching any file.',
  '2. Read the single matching task card under `.agents/skills/psb-*/SKILL.md` for your task.',
  '3. If `.studio/TASTE.md` exists, align with the photographer’s spacing, tone, voice, and watermark preferences.',
  '',
  '## 2. Conflict Guard & Safety Tiers',
  '',
  '- **Acquire lock before editing**: call MCP `psb_session_control` (`action: "begin"`) or run `psb session begin --root .` so Studio enters read-only lock mode.',
  '- **Release lock cleanly when done**: run checks first, then call `psb_session_control` (`action: "end"`) or `psb session end --root . --session <id>`. Never run `force-unlock` while another session is active.',
  '- **Respect `.studio/ai-policy.json`**: under `tiered` (default) or `staging`, high-impact edits stage into `.studio/ai-proposals/` for visual diff approval in Studio.',
  '',
  '## 3. Hard Red Lines',
  '',
  '- **NEVER write, overwrite, resize, or delete files inside `assets/originals/`** — originals are 100% read-only; derived images live in `assets/public/` and `dist/`.',
  '- **Zero GPS & Zero Plaintext Secrets**: never read, extract, or publish EXIF GPS coordinates; never write plaintext third-party API keys, access tokens, or passwords into `project.json`, `content/`, `blocks/`, or `.studio/` (in self-hosted mode, `.studio/auth.json`, `sessions.json`, and `mcp-tokens.json` are system-managed `0600` hashed credential stores).',
  '- **Custom blocks (`blocks/<id>/<version>/`)**: follow `.agents/skills/psb-prototype/SKILL.md` and `.agents/skills/psb-custom-block/SKILL.md` (`--psb-*` tokens, system fonts, static fallback, AST-safe `init({ root, inputs, params, signal, reducedMotion })` with no `innerHTML`, network calls, or storage).',
  '- **Use relative commands only**: run commands relative to this site directory—never hardcode machine-specific paths.',
  '',
  '## 4. Common Commands',
  '',
  '```bash',
  'psb check --root . --level save',
  'psb check --root .',
  'psb build --root . --preview',
  'psb verify --root .',
  'psb deploy-check --root .',
  'psb mcp --root .',
  '```',
  '',
].join('\n');

/**
 * 默认首页的地址：`index`（ADR-0086 / D-241）。产物层按「地址等于 `index` → 站点根
 * `index.html`」落语言根入口（`build-output.md` §2）；保留字检查对 `kind: 'home'` 豁免
 * （D-085），首页正是「占着 index 的那一个」。
 */
const HOME_ADDRESS = 'index';

/**
 * 会被纳入素材索引的扩展名（§5.1：`--assets` 只收图片）。
 *
 * 只用于「值不值得打开看一眼」：真正的格式判定交给 `readImageMeta`，它会读出真实格式，
 * 所以把 PNG 改名成 `.jpg` 也不会写进错误的 mime。
 */
const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tif',
  '.tiff',
  '.heic',
  '.heif',
  '.dng',
  '.cr2',
  '.cr3',
  '.nef',
  '.arw',
  '.raf',
  '.orf',
  '.rw2',
]);

/**
 * `.gitignore` 内容（`project-layout.md` §10 由工具生成，L-Q02：原件默认不进 Git）。
 *
 * 只忽略「本机状态」与「可重建产物」：草稿、事务目录、锁、派生图与产物清单都在里面，
 * 而 `assets/originals/` 按 D-031 默认不提交——原件大、有备份、可由用户自己决定。
 * `.trash/` 是删除回收区，不进 Git（ADR-0038 §2.2）：既有项目由写入 `.trash/` 的
 * 命令幂等补该行（`@psb/project-io` 的 `ensureTrashGitignoreLine`）。
 */
const GITIGNORE_TEXT = [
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

/** `.gitattributes`：换行统一 LF，二进制不给自动文本处理（`project-layout.md` §10）。 */
const GITATTRIBUTES_TEXT = [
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

/** 骨架里由 `init` 负责、值得回报给人看的条目（内部 `.drafts/`、`.txn/` 不列）。 */
const SKELETON_ENTRIES: readonly string[] = [
  'content/',
  'content/works/',
  'content/pages/',
  'assets/originals/',
  'assets/public/',
];

/** stdout 的值形状（§5.1 成功返回）。路径一律相对项目根的 POSIX 形式。 */
export interface InitCommandValue {
  readonly created: readonly string[];
  readonly noop: boolean;
  readonly projectPath: string;
  readonly sessionId?: string;
}

/** 本轮 init 写下的文件：路径 + 写入时 SHA-256。回滚前复算，防止删掉被替换过的对象。 */
interface WrittenFile {
  readonly path: string;
  readonly sha256: string;
}

/** `.git` 快照里的一条文件记录（相对路径 → 内容指纹与大小）。 */
interface GitFileFingerprint {
  readonly sha256: string;
  readonly size: number;
}

/**
 * 本轮 `git add` 的期望：相对路径 → 该文件作为 Git blob 的内容 OID。
 *
 * 两种算法都记：`git init` 的对象格式可能被用户全局配置改成 sha256。回滚时按索引
 * 里 OID 的长度选一种比对——**这是内容证据，不是路径名证据**（D-256）。`contentSha256`
 * 是文件原始字节的 SHA-256（不是 blob OID），用于提交后复核工作区未被改写（D-258）。
 */
interface StagedExpectation {
  readonly sha1: string;
  readonly sha256: string;
  readonly contentSha256: string;
}

/**
 * `git init` 成功后的 `.git` 所有权证明（D-254）。
 *
 * `entries` 是快照时 `.git` 里已经存在的每个文件；`dev` / `ino` / `birthtimeMs`
 * 是目录身份，用来发现「整个 `.git` 被换掉」。回滚只在这份证明仍然成立、且失败后
 * 新增的内容全部属于本轮提交产物时，才允许删除 `.git`。
 */
interface GitDirProof {
  readonly entries: ReadonlyMap<string, GitFileFingerprint>;
  readonly dev: number;
  readonly ino: number;
  readonly birthtimeMs: number;
}

/**
 * 失败回滚的唯一依据。
 *
 * `wrote` 为 false 表示还没进入写盘阶段（预检失败、取锁失败、锁内复检失败）：此时
 * 一个字节都不该删。`gitCreated` 只在 `.git` 由本轮 `git init` 创建时为 true，
 * 回滚才允许移除它——而且必须拿 `gitProof` 证明它还属于本轮。
 */
interface InitTrace {
  rootMissing: boolean;
  wrote: boolean;
  gitCreated: boolean;
  gitProof: GitDirProof | null;
  written: WrittenFile[];
  /** 本轮实际交给 `git add` 的路径与期望 OID；空 Map 表示还没 stage。 */
  staged: Map<string, StagedExpectation>;
  /** 本轮提交说明的规范化形态（`git commit` 写进 `COMMIT_EDITMSG` 的就是它）。 */
  commitMessage: string | null;
  /**
   * 本轮写盘前**不存在**、由写入动作顺带创建的目录（当前只有 `.agents` 树）。
   *
   * 回滚只对这些目录做非递归 `rmdir`：既证明目录不是用户先放好的空壳，也保证
   * 里面一旦有他人文件就自动保留（`rmdir` 非空必失败）。
   */
  ownedDirs: string[];
}

/**
 * 建项目（§5.1）。
 *
 * 目标根允许不存在：`mkdir -p` 之后照样能建。已存在且非空、又没有 `project.json` 的目录
 * 一律拒绝（`target-not-empty`）——往里写骨架会把用户的东西搅成一锅。
 */
export async function runInit(
  ctx: CommandContext,
  input: { readonly global: GlobalArgs; readonly init: InitArgs },
): Promise<CommandOutcome> {
  const { global, init } = input;
  const root = global.root;
  const projectPath = toPosixPath(relative(ctx.cwd, root));

  /** 人读进度只走 stderr，且 `--quiet` 关闭（§3.2）。 */
  const progress = (text: string): void => {
    if (!global.quiet) {
      ctx.deps.stderr(`psb: init ${text}\n`);
    }
  };

  // 失败时要把自己造的东西收回去，所以这些状态在回调外持有（§5.1 的「不留半个项目」）。
  const trace: InitTrace = {
    rootMissing: false,
    wrote: false,
    gitCreated: false,
    gitProof: null,
    written: [],
    staged: new Map(),
    commitMessage: null,
    ownedDirs: [],
  };

  try {
    // §4.2 第 1 步：版本门先于一切。读不到 `project.json`（全新目录）不算问题。
    // F1-01：init 写现行 v2，故用 init 专用门；共享 `versionGate` 仍守旧写链的 1。
    const gate = await gateInitVersion(root);
    if (gate !== null) {
      return failed(gate);
    }

    const existing = await readStoredProject(root);

    if (existing.kind === 'legacy') {
      // 旧格式不再被生产，也不能被 init 就地升级：拒写，一个字节都不动。
      return failed(preconditionError('invalid-state', PROJECT_FILE_NAME));
    }

    if (existing.kind === 'invalid') {
      // 有 `project.json` 但不是这份文档：形状错按 schema 报（退出码 2），不覆盖。
      return failed(
        schemaError([
          {
            path: PROJECT_FILE_NAME,
            expected: 'project.json 符合 docs/specs/data-model.md §6.4',
            received: '无法解析或形状不符',
            sourceFile: PROJECT_FILE_NAME,
          },
        ]),
      );
    }

    if (existing.kind === 'v2') {
      // 用已保存的风格族比较，不因再次 init 改写既有项目。
      const desired = buildProject(root, init, existing.value.site.styleFamily, ctx.deps.newId());
      // §6 幂等（ADR-0086 / D-241 修订）：只比 init 拥有的投影
      // （`schemaVersion` / `site` / `settings`）。默认首页的 ULID 每次生成必不同，
      // `navigation` / `addresses` 又是用户内容的落点（首页 id、地址、导航条目都随
      // 使用变化），把它们算进比较面会把每次二次 init 都误报成「参数不同」。比较面
      // 收紧后两个分支仍一律 noop、不写盘，语义不变，只修人读提示。
      const projection = (project: ProjectV2): string =>
        canonicalJson({
          schemaVersion: project.schemaVersion,
          site: project.site,
          settings: project.settings,
        });
      if (projection(existing.value) === projection(desired)) {
        progress('目标已是本项目，未做任何改动');
        return succeeded({
          created: [],
          noop: true,
          projectPath,
          ...(global.session === undefined ? {} : { sessionId: global.session }),
        });
      }
      // `project.json` 在、但本次参数与它不同：**仍然是幂等空跑**。
      //
      // §6 把 init 的第二次执行定义成 `ok:true` + `noop:true` + `created:[]`，没有「参数不同
      // 就报错」这一分支；§5.1 的退出码 2 只覆盖「目录非空且**没有** project.json」。所以这
      // 里不覆盖、不失败，只把差异说到 stderr（人读），让人自己决定要改哪个参数。
      progress('目标已是本项目（本次参数与既有 project.json 不同），未做任何改动');
      return succeeded({
        created: [],
        noop: true,
        projectPath,
        ...(global.session === undefined ? {} : { sessionId: global.session }),
      });
    }

    // 先判目录形态（§5.1），再检查显式搭配的资源。
    const state = await inspectDirectory(root);
    if (state === 'file') {
      return failed(preconditionError('invalid-state', root));
    }
    trace.rootMissing = state === 'missing';
    if (state === 'non-empty') {
      return failed(preconditionError('target-not-empty', root));
    }

    if (init.presetExplicit === true) {
      progress('现行项目格式不写 preset，已忽略 --preset');
    }
    const siteTemplate = init.siteTemplate ?? 'blank';
    const homeId = ctx.deps.newId();
    const desired = buildProject(root, init, null, homeId);
    const home = buildHomePage(init, desired.site.locales, homeId);
    const skeleton =
      siteTemplate === 'blank'
        ? { project: desired, pages: [home], collections: [] }
        : await assembleSiteTemplate(
            siteTemplate,
            desired,
            home,
            ctx.deps.productionStyleFamilyRoots ?? [],
            ctx.deps.newId,
          );
    if (skeleton === null) {
      const detail = 'site-template-unavailable: ' + siteTemplate;
      progress('整站搭配不可用：' + siteTemplate);
      return failed(envError({ reason: 'io-error', stderrTail: detail }));
    }
    const project = ProjectV2Schema.parse(skeleton.project);
    const pages = skeleton.pages.map((page) => PageV2Schema.parse(page));
    const collections = CollectionSchema.array().parse(skeleton.collections);

    // §5.1 退出码 3 的来源：写路径必须取锁，拿不到就是 `locked`，不是 `env`。
    const locked = await withWriteLock(
      root,
      {
        appVersion: ctx.deps.appVersion,
        ...(global.session === undefined ? {} : { sessionId: global.session }),
      },
      { waitSeconds: global.waitSeconds },
      async (): Promise<{ created: string[] }> => {
        // 预检与取锁之间可能有另一个写入者：锁内复检目录仍为空，非空就中止。
        // 取锁动作本身会写下本轮的 `.lock`，所以复检要把它排除在外。
        const stateInLock = await inspectDirectoryUnderLock(root);
        if (stateInLock === 'file') {
          throw new InitAbort(preconditionError('invalid-state', root));
        }
        if (stateInLock === 'non-empty') {
          throw new InitAbort(preconditionError('target-not-empty', root));
        }
        try {
          const created = await writeSkeleton(
            ctx,
            global,
            init,
            root,
            project,
            pages,
            collections,
            trace,
            progress,
          );
          return { created };
        } catch (error) {
          // D-254：回滚必须在写锁内完成。锁释放到清理之间的窗口里，协作写入者可能
          // 已经动过目标；那时再按「启动前 .git 不存在」删目录就是误删他人内容。
          if (error instanceof InitError && error.keepAll) {
            // D-261：首提交已经落到 HEAD（或目标里出现了外部历史）之后，再「收回本轮
            // 产物」只会留下一笔历史对应不上文件的残缺站点。这类失败整体保留，一个字节不删。
            throw new InitWriteFailed(error, ['首笔历史与现场已整体保留，未删除任何文件。']);
          }
          const notes = await rollback(root, trace);
          throw new InitWriteFailed(error, notes);
        }
      },
    );

    if (!locked.ok) {
      // 修复 B：取锁失败表示本轮从未进入写盘回调，目录里的任何东西都不是我们写的。
      // 因此零回滚——尤其不能删除他人刚放入的文件或 `.lock`。
      return failed(locked.failure);
    }

    progress('完成');
    return succeeded({
      created: locked.value.created,
      noop: false,
      projectPath,
      ...(global.session === undefined ? {} : { sessionId: global.session }),
    });
  } catch (error) {
    if (error instanceof InitAbort) {
      // 锁内复检失败：目录不是我们该动的东西，保持原样。
      return failed(error.failure);
    }
    if (error instanceof InitWriteFailed) {
      if (!global.quiet) {
        const detail =
          error.inner instanceof Error
            ? `${error.inner.name}: ${error.inner.message}`
            : String(error.inner);
        ctx.deps.stderr(`psb: init 未完成：${detail}\n`);
        for (const note of error.notes) {
          ctx.deps.stderr(`psb: ${note}\n`);
        }
      }
      return failed(withRollbackNotes(failureForInitError(error.inner), error.notes));
    }
    // 写盘回调之外抛出的错误（锁文件写失败等）：`wrote` 未置位，没有可回滚对象。
    if (!global.quiet) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      ctx.deps.stderr(`psb: init 未完成：${detail}\n`);
    }
    return failed(failureForInitError(error));
  }
}

/**
 * 真正写盘的部分（已在锁内）。
 *
 * 顺序固定：目录骨架 → `project.json` → 默认首页 → 两个 git 配置文件 → 素材 → `git init` →
 * 首次 commit。前五步任意一步抛错都会让 `runInit` 的 catch 回滚；`git init` 失败按 §5.1
 * 是 `env`。
 */
async function writeSkeleton(
  ctx: CommandContext,
  global: GlobalArgs,
  init: InitArgs,
  root: string,
  project: ProjectV2,
  pages: readonly PageV2[],
  collections: readonly Collection[],
  trace: InitTrace,
  progress: (text: string) => void,
): Promise<string[]> {
  const created: string[] = [];
  // 从这里开始才允许回滚删除；之前的失败（预检、锁、锁内复检）一个字节都不动。
  trace.wrote = true;

  await mkdir(root, { recursive: true });
  // 目录骨架的唯一创建者：`project-layout.md` §2 的可执行投影（含 `assets/public`、`.txn` 等）。
  await ensureProjectLayout(root);

  await writeProjectV2(root, project);
  await rememberWritten(trace, join(root, PROJECT_FILE_NAME));
  created.push(PROJECT_FILE_NAME);

  for (const page of pages) {
    const pagePath = join(pagesDirPath(root), `${page.id}.md`);
    await writeTextAtomic(pagePath, writeFrontMatter(page, ''));
    await rememberWritten(trace, pagePath);
    created.push(`content/pages/${page.id}.md`);
  }
  if (collections.length > 0) {
    const path = collectionsFilePath(root);
    await writeTextAtomic(path, canonicalJson(collections));
    await rememberWritten(trace, path);
    created.push('content/collections.json');
  }

  const gitignorePath = join(root, GITIGNORE_FILE_NAME);
  await writeTextAtomic(gitignorePath, GITIGNORE_TEXT);
  await rememberWritten(trace, gitignorePath);
  created.push(GITIGNORE_FILE_NAME);

  const gitattributesPath = join(root, GITATTRIBUTES_FILE_NAME);
  await writeTextAtomic(gitattributesPath, GITATTRIBUTES_TEXT);
  await rememberWritten(trace, gitattributesPath);
  created.push(GITATTRIBUTES_FILE_NAME);

  created.push(...SKELETON_ENTRIES);

  // 说明书出厂包（ADR-0033 §2.1 / ADR-0036 / ADR-0114）：内容一律来自生成物常量（D-171，
  // init 不读任何外部资源目录）；目标已存在则跳过，不覆盖用户改过的文件。
  const skillFiles = await writeSkillBundle(root, trace);
  created.push(...skillFiles);
  if (skillFiles.length > 0) {
    progress(`说明书 ${skillFiles.length} 个文件 → .agents/skills/`);
  }

  // 站点根目录 AGENTS.md（ADR-0114）：幂等写入，已存在则跳过，不覆盖用户修改。
  const agentsCreated = await writeRootAgents(root, trace);
  if (agentsCreated !== null) {
    created.push(agentsCreated);
  }

  if (init.assetsDir !== undefined) {
    progress(`导入素材：${init.assetsDir}`);
    const result = await importAssets(ctx, init, root, trace);
    if (result.assets.length > 0) {
      // 裸 JSON 数组：`project.ts` 的 `AssetSchema.array()` 读的就是这个形态（data-model.md §4）。
      const indexPath = join(root, 'content', ASSETS_FILE_NAME);
      await writeTextAtomic(indexPath, canonicalJson(result.assets));
      await rememberWritten(trace, indexPath);
      created.push(`content/${ASSETS_FILE_NAME}`);
      created.push(...result.created);
    }
  }

  // §5.1：`git init` 总是跑；`--no-commit` 只跳过首次 commit。
  // 先记录 `.git` 是否由本轮创建：失败回滚只允许删本轮创建的 `.git`。
  trace.gitCreated = !(await pathExists(join(root, '.git')));
  const initialized = await gitInit(root);
  if (!initialized.ok) {
    throw new InitError('git-init', initialized.diagnostics.map((item) => item.code).join(','));
  }
  // D-254：`git init` 成功之后立刻给 `.git` 拍快照。之后哪怕首笔提交失败，回滚也
  // 只能删「快照不变 + 新增内容全是本次提交产物」的 `.git`；拿不到快照就保留。
  if (trace.gitCreated) {
    trace.gitProof = await snapshotGitDir(join(root, '.git'));
  }

  // §5.1 / §7：`--no-commit` 只管首次 commit，`git init` 照跑。
  if (!global.noCommit) {
    await commitInitial(ctx, root, project, created, trace, progress);
  }

  return created;
}

/**
 * 写说明书出厂包（ADR-0033 §2.1、ADR-0036 §2.5、ADR-0114）。
 *
 * 19 份 `SKILL.md` 与 `_shared/version.json` 的内容一律来自生成物
 * `skills.generated.ts`（D-171：init 不读任何外部资源目录，开发态 / npm 包 /
 * 安装包走同一条代码路径）。「目标已存在则跳过，不覆盖」：被用户或 AI 改过的
 * 说明书是用户资产（ADR-0033 §2.4），init 只补缺失的文件。
 *
 * 返回 POSIX 相对路径（进 `created`，即首笔提交的 stage 清单——`.agents/` 进 Git）。
 */
async function writeSkillBundle(root: string, trace: InitTrace): Promise<string[]> {
  const created: string[] = [];

  // 回滚归属：写之前记录 `.agents` 树里尚不存在的目录。缺失的目录必然会在本次
  // 写入中收到至少一个文件（其中原本不可能有文件），因此「写前缺失 + 回滚时为空」
  // 足以证明目录由本轮创建；用户先放好的同名目录（哪怕为空）不会被当作本轮产物。
  const ownedCandidates = [
    join(root, '.agents'),
    join(root, '.agents', 'skills'),
    join(root, '.agents', '_shared'),
    ...new Set(
      Object.keys(SKILL_FILES).map((key) => join(root, '.agents', 'skills', dirname(key))),
    ),
  ];
  for (const dir of ownedCandidates) {
    if (!(await pathExists(dir))) {
      trace.ownedDirs.push(dir);
    }
  }

  for (const [key, file] of Object.entries(SKILL_FILES)) {
    const relativePath = `.agents/skills/${key}`;
    const absolute = join(root, ...relativePath.split('/'));
    if (await existsFile(absolute)) {
      continue;
    }
    await writeTextAtomic(absolute, file.content);
    await rememberWritten(trace, absolute);
    created.push(relativePath);
  }

  // 清单在 `.agents/_shared/`，不在 `.agents/skills/` 里：仓库与用户项目同一口径，
  // 唯一真源（ADR-0040；ADR-0033 §2.1 原文即此路径）。
  const manifestRelative = '.agents/_shared/version.json';
  const manifestAbsolute = join(root, ...manifestRelative.split('/'));
  if (!(await existsFile(manifestAbsolute))) {
    await writeTextAtomic(manifestAbsolute, SHARED_VERSION_JSON);
    await rememberWritten(trace, manifestAbsolute);
    created.push(manifestRelative);
  }

  return created;
}

/**
 * 幂等写入站点根目录 `AGENTS.md`（ADR-0114）。
 *
 * 已存在则跳过，绝不覆盖用户或 AI 在站点内追加的项目约定。
 */
async function writeRootAgents(root: string, trace: InitTrace): Promise<string | null> {
  const agentsAbsolute = join(root, AGENTS_FILE_NAME);
  if (await existsFile(agentsAbsolute)) {
    return null;
  }
  await writeTextAtomic(agentsAbsolute, SITE_ROOT_AGENTS_MD);
  await rememberWritten(trace, agentsAbsolute);
  return AGENTS_FILE_NAME;
}

/**
 * 首次 commit（§7）。
 *
 * 先看 `git status`：工作区已经干净就不提交——空 commit 是幂等性最容易被破坏的地方，
 * 而 §6 明确要求二次执行不能多出提交。
 */
async function commitInitial(
  ctx: CommandContext,
  root: string,
  project: ProjectV2,
  created: readonly string[],
  trace: InitTrace,
  progress: (text: string) => void,
): Promise<void> {
  const status = await gitStatus(root);
  if (!status.ok) {
    return;
  }
  if (status.value.clean) {
    return;
  }

  // 只 stage 真的写下的**文件**（`trace.written` 是绝对路径），不 stage 目录：
  // 空目录在 git 里不存在，`git add <空目录>` 会因 pathspec 不匹配而失败。
  // `assets/originals/**` 被 `.gitignore` 忽略（D-031），`git add` 命中 ignore 规则
  // 同样以非零退出，所以这里按相对路径前缀排除——删掉它就是把「原件不进 Git」写死。
  const paths = trace.written
    .map((item) => toPosixPath(relative(root, item.path)))
    .filter((item) => !item.startsWith('assets/originals/'));
  if (paths.length === 0) {
    // 没有本轮写下的文件：索引里剩下的只可能是别人的暂存，不能替它提交。
    return;
  }

  const message = formatCommitMessage({
    command: 'init',
    summary: `${project.site.name}（${project.site.locales.join('/')}）`,
    details: {
      styleFamily:
        project.site.styleFamily === null
          ? 'blank'
          : `${project.site.styleFamily.id}@${project.site.styleFamily.version}`,
      locales: project.site.locales.join(','),
      sourceLocale: project.site.sourceLocale,
      assets: countImported(created),
    },
  });

  // D-256：stage 与 commit 拆开。stage 之前逐个复算内容并记下 blob OID，回滚时才能
  // 用「索引条目 + 对象内容」证明哪些东西属于本轮，而不是把 index/objects 路径本身
  // 当所有权。写盘后被人改过的文件拒绝提交——不能把未知内容写进首笔历史。
  for (const relativePath of paths) {
    const absolute = join(root, ...relativePath.split('/'));
    let bytes: Buffer;
    try {
      bytes = await readFile(absolute);
    } catch {
      throw new InitError('git-stage', relativePath);
    }
    const recorded = trace.written.find((item) => item.path === absolute);
    if (recorded === undefined || sha256Hex(bytes) !== recorded.sha256) {
      throw new InitError('git-stage', `${relativePath}（写盘后已被修改，拒绝提交未知内容）`);
    }
    trace.staged.set(relativePath, {
      sha1: gitBlobOid('sha1', bytes),
      sha256: gitBlobOid('sha256', bytes),
      contentSha256: sha256Hex(bytes),
    });
  }
  trace.commitMessage = normalizeCommitMessage(message);

  // D-261：本轮路径只进候选目录——真实的索引、HEAD、引用在这一步都不碰。初始化期间
  // 别人暂存的内容留在用户索引里；与本轮路径重合时，由对齐阶段保留他的条目并报告。
  const expectedBlobs = new Map<string, ExpectedBlob>();
  for (const [relativePath, expectation] of trace.staged) {
    expectedBlobs.set(relativePath, { sha1: expectation.sha1, sha256: expectation.sha256 });
  }
  const outcome = await gitCreateInitialCommit(root, {
    message,
    paths,
    expectedBlobs,
    // 首笔记录用应用身份，作用域仅限这一条命令（不读也不写用户 Git 配置）。
    identity: APP_GIT_IDENTITY,
    // 候选树核对通过之后、HEAD 转正之前：工作区必须还是本轮写下的字节。钩子或外部
    // 进程改了盘上文件却没有重新暂存时，提交是对的而盘上已被换掉——不能当成功建站，
    // 而且必须在 HEAD 动之前拦下。
    inspectWorktree: async () => {
      for (const relativePath of paths) {
        const wanted = trace.staged.get(relativePath);
        const bytes = await readFile(join(root, ...relativePath.split('/'))).catch(() => null);
        if (wanted === undefined || bytes === null || sha256Hex(bytes) !== wanted.contentSha256) {
          throw new Error(`${relativePath}（转正之前工作区内容已被改写）`);
        }
      }
    },
  });
  if (outcome.ok) {
    progress(`提交 ${outcome.commitId.slice(0, 7)}`);
    for (const relativePath of outcome.index.preserved) {
      progress(`注意：${relativePath} 在初始化期间被另一进程暂存了不同内容，已原样保留、未覆盖`);
    }
    if (outcome.leftover !== undefined) {
      // D-264：清理是收尾，不是结果。站点、首笔历史、真实索引都已确定，这里只如实
      // 报告遗留的一次性候选目录，不把这些已完成的事情说成失败。
      progress(
        `注意：一次性候选目录未能清理（${outcome.leftover}），已保留；站点文件、首笔历史与暂存区不受影响`,
      );
    }
    return;
  }
  throw initialCommitFailure(outcome);
}

/**
 * 把首提交的失败翻成 init 的失败（D-261）。
 *
 * 说明文字的开头是固定标记：桌面按它给出准确提示（`reason` 是冻结规格里的封闭集合，
 * 不能为这几类新增取值）。`keepAll` 为 true 表示 HEAD 已经动过、或目标里出现了外部
 * 历史——这两类不能按「未提交」收回本轮产物。
 */
function initialCommitFailure(
  outcome: Exclude<InitialCommitResult, { readonly ok: true }>,
): InitError {
  if (outcome.phase === 'unconfirmed') {
    return new InitError(
      'git-commit',
      `首提交的引用事务结果无法确认（${outcome.detail}），站点文件与用户暂存已整体保留，锁未释放`,
      true,
    );
  }
  if (outcome.phase === 'head-moved') {
    return new InitError(
      'git-commit',
      `目标文件夹里出现了外部 Git 历史（${outcome.detail}），已整体保留`,
      true,
    );
  }
  if (outcome.phase === 'index-unaligned') {
    return new InitError(
      'git-commit',
      `首笔历史已生成，但暂存区未能同步到 HEAD（${outcome.detail}），站点文件与历史已保留`,
      true,
    );
  }
  if (outcome.reason === 'index-locked') {
    return new InitError('git-commit', '索引锁已被占用（.git/index.lock），未生成首提交');
  }
  if (outcome.reason === 'rejected') {
    return new InitError('git-commit', `首提交被否决：${outcome.detail}，站点未生成首提交`);
  }
  return new InitError(
    'git-commit',
    `首提交没有完成：${outcome.detail}${outcome.stderr === '' ? '' : `\n${outcome.stderr}`}`,
  );
}

/** `created` 里素材索引的条数只能靠条目本身数——它们是 `assets/originals/…` 前缀。 */
function countImported(created: readonly string[]): number {
  return created.filter((item) => item.startsWith('assets/originals/')).length;
}

/**
 * 内部错误：把「git 这一步失败」与 Node IO 错误区分开，便于统一映射到 §3.4。
 *
 * `keepAll` 为 true（D-261）表示失败发生在 HEAD 已经动过之后、或目标里出现了外部历史：
 * 这时不能按「未提交」收回本轮产物，现场整体保留。
 */
class InitError extends Error {
  constructor(
    readonly stage: string,
    detail: string,
    readonly keepAll = false,
  ) {
    super(`${stage} 失败${detail === '' ? '' : `：${detail}`}`);
    this.name = 'InitError';
  }
}

/**
 * 锁内复检失败：已确定目录不该由本轮改写，且一个字节都还没写。
 * 外层捕获后直接返回失败，**不做回滚**（回滚没有可删的对象，却可能删到别人）。
 */
class InitAbort extends Error {
  constructor(readonly failure: CliFailure) {
    super(failure.errorKind);
    this.name = 'InitAbort';
  }
}

/**
 * 写盘失败：回滚已经在**写锁内**跑完（D-254），notes 是「哪些外部内容让我们保留
 * 现场」。原错误保持不变，`failureForInitError` 仍按原规则映射 errorKind。
 */
class InitWriteFailed extends Error {
  readonly keepLock: boolean;

  constructor(
    readonly inner: unknown,
    readonly notes: readonly string[],
  ) {
    super('init write failed');
    this.name = 'InitWriteFailed';
    // 首提交已写入/外部历史/索引未对齐/结果无法确认：锁与现场一起保留，不能释放后
    // 让仍存活的钩子或写进程在无锁状态下继续写（r96）。
    this.keepLock = inner instanceof InitError && inner.keepAll;
  }
}

/**
 * 复制并登记素材（§5.1：只入 `Asset` 与原件，**绝不建 `Work`**）。
 *
 * 过滤链：扩展名 → `readImageMeta`（读不出来就跳过，不改名不猜测）→ `sha256File`。
 * 同名原件按内容寻址：`assets/originals/<sha256>.<ext>`，同一张图重复导入只写一次
 * （`project-layout.md` §5、`data-model.md` §4 的 `originalPath` 口径）。
 */
async function importAssets(
  ctx: CommandContext,
  init: InitArgs,
  root: string,
  trace: InitTrace,
): Promise<{ assets: Asset[]; created: string[] }> {
  const sourceDir = init.assetsDir;
  if (sourceDir === undefined) {
    return { assets: [], created: [] };
  }

  const assets: Asset[] = [];
  const created: string[] = [];
  const seenSha = new Set<string>();
  const files = await listImageFiles(sourceDir);
  const importedAt = ctx.deps.now().toISOString();

  for (const file of files) {
    const meta = await readImageMeta(file).catch(() => null);
    if (meta === null) {
      // 扩展名像图片、内容读不出来：跳过而不是猜测（§5.1 只收能确定元数据的图）。
      if (!ctx.deps.env['PSB_QUIET']) {
        ctx.deps.stderr(`psb: init 跳过无法识别的图片：${file}\n`);
      }
      continue;
    }

    const mime = mimeForFormat(meta.format);
    const extension = extensionForFormat(meta.format);
    if (mime === null || extension === null) {
      continue;
    }

    const sha256 = await sha256File(file);
    if (seenSha.has(sha256)) {
      continue;
    }
    const originalRelative = `assets/originals/${sha256}${extension}`;
    const originalAbsolute = join(root, originalRelative.replaceAll('/', sep));

    if (!(await existsFile(originalAbsolute))) {
      await cp(file, originalAbsolute);
      // 哈希已经算过（内容寻址就是它的哈希），直接记录，回滚时复算比对。
      trace.written.push({ path: originalAbsolute, sha256 });
      created.push(originalRelative);
    }

    const ambientColors = await extractAmbientColors(originalAbsolute).catch(() => undefined);

    const candidate = {
      id: ctx.deps.newId(),
      sha256,
      bytes: meta.bytes,
      mime,
      width: meta.width,
      height: meta.height,
      originalPath: originalRelative,
      importedAt,
      title: '',
      text: {},
      exif: null,
      params: [],
      ...(ambientColors === undefined ? {} : { ambientColors }),
    };

    // 形状再过一遍 `AssetSchema`：宁可少一条，也不要写进一份读不回来的索引。
    const parsed = AssetSchema.safeParse(candidate);
    if (!parsed.success) {
      continue;
    }
    assets.push(parsed.data);
    seenSha.add(sha256);
  }

  return { assets, created };
}

/** `ImageMeta.format` → `Asset.mime`（`data-model.md` §4 及 §13 的封闭集合）。 */
function mimeForFormat(format: string): Asset['mime'] | null {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'tiff':
      return 'image/tiff';
    case 'heic':
      return 'image/heic';
    case 'dng':
      return 'image/x-adobe-dng';
    case 'cr2':
      return 'image/x-canon-cr2';
    case 'cr3':
      return 'image/x-canon-cr3';
    case 'nef':
      return 'image/x-nikon-nef';
    case 'arw':
      return 'image/x-sony-arw';
    case 'raf':
      return 'image/x-fuji-raf';
    case 'orf':
      return 'image/x-olympus-orf';
    case 'rw2':
      return 'image/x-panasonic-rw2';
    default:
      return null;
  }
}

/** `ImageMeta.format` → 原件扩展名。用规范扩展名，保证同一张图永远同一个路径。 */
function extensionForFormat(format: string): string | null {
  switch (format) {
    case 'jpeg':
      return '.jpg';
    case 'png':
      return '.png';
    case 'webp':
      return '.webp';
    case 'tiff':
      return '.tif';
    case 'heic':
      return '.heic';
    case 'dng':
      return '.dng';
    case 'cr2':
      return '.cr2';
    case 'cr3':
      return '.cr3';
    case 'nef':
      return '.nef';
    case 'arw':
      return '.arw';
    case 'raf':
      return '.raf';
    case 'orf':
      return '.orf';
    case 'rw2':
      return '.rw2';
    default:
      return null;
  }
}

/** 逐层列图片文件（跳过隐藏目录；排序保证同一批素材的 `created` 顺序稳定）。 */
async function listImageFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const absolute = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.')) {
        files.push(...(await listImageFiles(absolute)));
      }
      continue;
    }
    if (entry.isFile() && IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(absolute);
    }
  }
  return files.sort();
}

/**
 * 目标目录形态（§5.1 的前置判定）。
 *
 * `file` 是「根被一个文件占着」，与 `non-empty` 分开报：用户能改的处置方式不一样。
 */
async function inspectDirectory(root: string): Promise<'missing' | 'empty' | 'non-empty' | 'file'> {
  try {
    const info = await stat(root);
    if (!info.isDirectory()) {
      return 'file';
    }
  } catch {
    return 'missing';
  }
  const entries = await readdir(root);
  return entries.length === 0 ? 'empty' : 'non-empty';
}

/**
 * 锁内复检：取锁动作本身会写下本轮的 `.lock`，所以判断「目录是否仍为空」时必须
 * 排除它；其余任何条目都视为「另一写入者已经动过这个目录」。
 */
async function inspectDirectoryUnderLock(
  root: string,
): Promise<'missing' | 'empty' | 'non-empty' | 'file'> {
  try {
    const info = await stat(root);
    if (!info.isDirectory()) {
      return 'file';
    }
  } catch {
    return 'missing';
  }
  const entries = (await readdir(root)).filter((entry) => entry !== LOCK_FILE_NAME);
  return entries.length === 0 ? 'empty' : 'non-empty';
}

/** init 写出的现行项目格式版本（`data-model.md` §6.4 的 v2）。 */
const INIT_SCHEMA_VERSION = 2;

/**
 * init 专用版本门（F1-01）。
 *
 * 为什么不复用 `versionGate`：它服务的是旧写链（`content` / `link` / `export` / `session`），
 * 上限是 1；放宽它等于顺带打开未接线的 v2 写权限。这里只回答「init 能不能碰这个目录」：
 * - `> 2`：未来版本，`version`（退出 6）；
 * - `=== 1`：旧格式，`precondition invalid-state`（退出 2，不迁移、不覆盖）；
 * - `null`：没有 `project.json` 或坏 JSON，交给 `readStoredProject` 分档。
 */
async function gateInitVersion(root: string): Promise<CliFailure | null> {
  const found = await readSchemaVersion(root);
  if (found !== null && found > INIT_SCHEMA_VERSION) {
    return versionError({ found, supported: INIT_SCHEMA_VERSION });
  }
  if (found === 1) {
    return preconditionError('invalid-state', PROJECT_FILE_NAME);
  }
  return null;
}

/** 初始 `site.styleFamily` 的形状（取自 `ProjectV2`，不另造类型）。 */
type InitialStyleFamily = ProjectV2['site']['styleFamily'];

/**
 * 已被别的命令写下的 `project.json`。
 *
 * 本批把「解析成功」收紧成「合法 v2」：旧格式（`schemaVersion: 1`）单独成档，
 * 由 `runInit` 报 `precondition invalid-state`；其余形状错一律 `schema`。
 */
async function readStoredProject(
  root: string,
): Promise<
  { kind: 'missing' } | { kind: 'legacy' } | { kind: 'invalid' } | { kind: 'v2'; value: ProjectV2 }
> {
  let text: string;
  try {
    text = await readFile(join(root, PROJECT_FILE_NAME), 'utf8');
  } catch {
    return { kind: 'missing' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    return { kind: 'invalid' };
  }

  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as { schemaVersion?: unknown }).schemaVersion === 1
  ) {
    return { kind: 'legacy' };
  }

  const current = ProjectV2Schema.safeParse(parsed);
  return current.success ? { kind: 'v2', value: current.data } : { kind: 'invalid' };
}

/**
 * 组装要写入的 `project.json`（现行 v2：`site.styleFamily` 取代旧的 `site.preset`）。
 *
 * 默认值口径不变：名字取目录名、`footer` 为空、`basePath` 为空、参数开关打开。
 * 地址表按 ADR-0086 / D-241 写默认首页：init 声明的**每一个**语言都让首页持
 * `index`（D-021 地址按语言分池不继承——只在源语言写地址，其余语言根照样打不开）；
 * `navigation` 仍为 `[]`（不自动入导航，M05-R02）。
 */
function buildProject(
  root: string,
  init: InitArgs,
  styleFamily: InitialStyleFamily,
  homeId: string,
): ProjectV2 {
  const name = init.name ?? directoryName(root);
  const locales = init.locales.length > 0 ? [...init.locales] : [init.sourceLocale];
  const addresses: ProjectV2['addresses'] = {};
  for (const locale of locales) {
    addresses[locale] = { [homeId]: HOME_ADDRESS };
  }
  return {
    schemaVersion: 2,
    site: {
      name,
      author: init.author,
      sourceLocale: init.sourceLocale,
      locales,
      styleFamily,
      favicon: null,
      footer: {},
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [],
    addresses,
  };
}

/**
 * 组装默认首页骨架（ADR-0086 / D-241）。
 *
 * `kind: 'home'`、根级（`parentId: null`）、`order: 0`、`withdrawn: false`、
 * `inNavigation: false`（导航默认值不擅改）、`layout` 与向导建页同形（空 blocks、
 * neutral chrome）。`title` 是固定角色名——源语言以 `zh` 开头给「首页」，否则
 * "Home"：角色名不是替用户决定的公开内容，空骨架里没有任何伪造文案（照片、
 * 作者介绍、「敬请期待」一概不写）。`intro` 对每个声明语言都是空串。
 */
const DEFAULT_HOME_TITLES: Readonly<Record<Locale, string>> = {
  'zh-CN': '首页',
  'zh-TW': '首頁',
  en: 'Home',
  ja: 'ホーム',
};

function buildHomePage(init: InitArgs, locales: readonly string[], homeId: string): PageV2 {
  const intro: PageV2['intro'] = {};
  for (const locale of locales) {
    intro[locale] = '';
  }
  const titleLocale = resolveLocale(init.sourceLocale, 'en');
  return {
    id: homeId,
    kind: 'home',
    parentId: null,
    title: DEFAULT_HOME_TITLES[titleLocale],
    intro,
    inNavigation: false,
    order: 0,
    withdrawn: false,
    layout: {
      mode: 'blocks',
      blocks: [],
      chrome: { navigation: 'neutral', footer: 'neutral' },
    },
  };
}

/** 目录名做默认项目名；根是盘符（`E:\`）时退到固定名，避免出现空名字。 */
function directoryName(root: string): string {
  const name = basename(root);
  return name === '' ? 'psb-site' : name;
}

/**
 * 失败回滚：只清本轮可证明写下的对象（D-254）。
 *
 * 边界：
 * - 没进入写盘阶段（`wrote === false`）→ 什么都不删（取锁失败/锁内复检失败走这条）；
 * - 每个文件删除前复算 SHA-256，不匹配说明已被替换或修改 → 保留；
 * - `.git` 只有在「目录身份未变 + 快照里的文件逐字节未变 + 新增内容全是本次提交
 *   产物」时才删除；任何外部写入、外部替换、无法核对都保留现场；
 * - 骨架目录只做非递归 `rmdir`（非空自动失败），根目录只在启动前缺失时移除；
 * - 返回的 notes 是「为什么保留现场」，由调用方写进 stderr 与信封 `stderrTail`。
 */
async function rollback(root: string, trace: InitTrace): Promise<string[]> {
  const notes: string[] = [];
  if (!trace.wrote) {
    return notes;
  }

  for (const file of trace.written) {
    if (await fileMatchesHash(file.path, file.sha256)) {
      await rm(file.path, { force: true }).catch(() => undefined);
    }
  }
  trace.written.length = 0;

  // `.agents` 树：只删写前不存在、现在为空的目录（非空会被 rmdir 拒绝，现场保留）。
  for (const dir of [...trace.ownedDirs].sort((left, right) => right.length - left.length)) {
    await rmdir(dir).catch(() => undefined);
  }
  trace.ownedDirs.length = 0;

  if (trace.gitCreated) {
    await rollbackGitDir(root, trace, notes);
  }

  // 只移除仍为空的已知骨架目录；目录里有他人文件时 rmdir 会失败，现场保留。
  const skeletonDirs = PROJECT_LAYOUT.filter((entry) => entry.kind === 'directory')
    .map((entry) => entry.absolute(root))
    .sort((left, right) => right.length - left.length);
  for (const dir of skeletonDirs) {
    await rmdir(dir).catch(() => undefined);
  }

  // 根目录只在启动前不存在时才移除；非空时 rmdir 自动失败。
  if (trace.rootMissing) {
    await rmdir(root).catch(() => undefined);
  }
  return notes;
}

/**
 * `.git` 的归属核对与删除（D-254）。
 *
 * 为什么不能只看「启动前 `.git` 不存在」：git 在首笔提交里会跑用户/系统的钩子，
 * 钩子（或任何同目录的外部进程）可以在失败前写入 `.git/config`、`info/exclude`、
 * 甚至把整个目录换掉。那些内容不是本轮产物，删掉就是误删用户资产。
 *
 * 步骤：目录身份 → 原子重命名为隔离目录 → 逐文件比对快照 → 只有「全是本轮提交
 * 产物」才删除；否则改回 `.git`（若已被重建则保留隔离目录），并记下原因。
 */
async function rollbackGitDir(root: string, trace: InitTrace, notes: string[]): Promise<void> {
  const gitDir = join(root, '.git');
  if (!(await pathExists(gitDir))) {
    return;
  }
  const proof = trace.gitProof;
  if (proof === null) {
    notes.push('`.git` 是本次初始化期间出现的，但没有取得可靠快照；已保留现场，未删除。');
    return;
  }
  if (!(await gitDirMatchesIdentity(gitDir, proof))) {
    notes.push('`.git` 目录身份与初始化时不一致（可能已被替换）；已保留现场，未删除。');
    return;
  }

  const quarantine = join(root, `.git.psb-rollback-${randomBytes(6).toString('hex')}`);
  try {
    await rename(gitDir, quarantine);
  } catch {
    notes.push('无法锁定 `.git` 进行核对（重命名失败）；已保留现场，未删除。');
    return;
  }
  if (!(await gitDirMatchesIdentity(quarantine, proof))) {
    await restoreGitDir(gitDir, quarantine, notes, '核对途中目录身份变化');
    return;
  }

  const verdict = await inspectGitDir(quarantine, root, proof, trace);
  if (!verdict.removable) {
    await restoreGitDir(gitDir, quarantine, notes, verdict.reason);
    return;
  }
  try {
    await rm(quarantine, { recursive: true, force: true });
  } catch {
    await restoreGitDir(gitDir, quarantine, notes, '删除隔离目录失败');
  }
}

/** 把隔离目录改回 `.git`；若 `.git` 已被外部重建，绝不覆盖，保留隔离目录并报告。 */
async function restoreGitDir(
  gitDir: string,
  quarantine: string,
  notes: string[],
  reason: string,
): Promise<void> {
  if (await pathExists(gitDir)) {
    notes.push(
      `\`.git\` 含本次初始化之外的内容（${reason}）；新目录保持原样，本次创建的原目录保留在 ${basename(quarantine)}。`,
    );
    return;
  }
  try {
    await rename(quarantine, gitDir);
    notes.push(`\`.git\` 含本次初始化之外的内容（${reason}）；已保留现场，未删除。`);
  } catch {
    notes.push(
      `\`.git\` 含本次初始化之外的内容（${reason}）；现场保留在 ${basename(quarantine)}。`,
    );
  }
}

/** 记录 `git init` 刚结束时 `.git` 里每个文件的内容指纹与目录身份。 */
async function snapshotGitDir(gitDir: string): Promise<GitDirProof | null> {
  try {
    const identity = await stat(gitDir);
    const entries = new Map<string, GitFileFingerprint>();
    if (!(await collectGitFiles(gitDir, '', entries))) {
      return null;
    }
    return {
      entries,
      dev: identity.dev,
      ino: identity.ino,
      birthtimeMs: identity.birthtimeMs,
    };
  } catch {
    return null;
  }
}

async function collectGitFiles(
  base: string,
  relativePath: string,
  entries: Map<string, GitFileFingerprint>,
): Promise<boolean> {
  const dir = relativePath === '' ? base : join(base, ...relativePath.split('/'));
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const childRelative = relativePath === '' ? item.name : `${relativePath}/${item.name}`;
    if (item.isDirectory()) {
      if (!(await collectGitFiles(base, childRelative, entries))) {
        return false;
      }
      continue;
    }
    if (!item.isFile()) {
      // 符号链接等类型无法用「内容指纹」稳定核对：不给所有权证明。
      return false;
    }
    const absolute = join(dir, item.name);
    const info = await stat(absolute);
    entries.set(childRelative, { sha256: await sha256File(absolute), size: info.size });
  }
  return true;
}

/** 隔离目录里的内容是否仍然全部可归本轮；`removable: false` 时 `reason` 说明原因。 */
async function inspectGitDir(
  gitDir: string,
  root: string,
  proof: GitDirProof,
  trace: InitTrace,
): Promise<{ readonly removable: true } | { readonly removable: false; readonly reason: string }> {
  const seen = new Set<string>();
  const added: string[] = [];
  const problems: string[] = [];
  try {
    await inspectGitDirWalk(gitDir, '', proof, seen, added);
  } catch {
    return { removable: false, reason: '目录无法完整读取' };
  }
  for (const relativePath of proof.entries.keys()) {
    if (!seen.has(relativePath)) {
      problems.push(`${relativePath}（已缺失）`);
    }
  }
  problems.push(...(await inspectCommitOutput(root, gitDir, added, trace)));
  if (problems.length === 0) {
    return { removable: true };
  }
  const shown = problems.slice(0, 5).join('、');
  return {
    removable: false,
    reason: problems.length > 5 ? `${shown} 等 ${problems.length} 处` : shown,
  };
}

/**
 * 走一遍隔离目录：快照里的文件逐字节核对，快照之外的文件只登记、不在这里判归属。
 * 归属判定集中在 `inspectCommitOutput`，因为 `index` / `objects/**` 必须按内容核对。
 */
async function inspectGitDirWalk(
  base: string,
  relativePath: string,
  proof: GitDirProof,
  seen: Set<string>,
  added: string[],
): Promise<void> {
  const dir = relativePath === '' ? base : join(base, ...relativePath.split('/'));
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const childRelative = relativePath === '' ? item.name : `${relativePath}/${item.name}`;
    if (item.isDirectory()) {
      await inspectGitDirWalk(base, childRelative, proof, seen, added);
      continue;
    }
    if (!item.isFile()) {
      added.push(childRelative);
      continue;
    }
    const expected = proof.entries.get(childRelative);
    if (expected === undefined) {
      added.push(childRelative);
      continue;
    }
    const absolute = join(dir, item.name);
    const info = await stat(absolute);
    if (info.size !== expected.size || (await sha256File(absolute)) !== expected.sha256) {
      // 快照里已有的文件被改过：直接记一条不可归属的原因（见调用方 problems 的合并）。
      added.push(`${childRelative}\u0000changed`);
    }
    seen.add(childRelative);
  }
}

/**
 * 判定「首笔提交尝试」新增的 `.git` 内容是否全部可归本轮（D-256）。
 *
 * - `index`：拿 `git ls-files --stage -z` 读逻辑条目；每条路径必须在本轮 stage 清单里，
 *   OID 必须等于本轮文件内容算出的 blob OID，stage 0、mode 100644。出现外来条目 → 保留。
 * - `objects/**`：逐个解压核对对象头、类型、大小与 OID；blob 必须在本轮 OID 集合里，
 *   tree 只能引用本轮 blob 或已核对的 tree。commit/tag、坏对象、pack、未知路径 → 保留。
 * - `COMMIT_EDITMSG`：内容必须等于本轮提交说明。
 * - 其它任何新增（`refs/**`、`logs/**`、`index.lock`、钩子、config 等）→ 保留。
 */
async function inspectCommitOutput(
  root: string,
  gitDir: string,
  added: readonly string[],
  trace: InitTrace,
): Promise<string[]> {
  const problems: string[] = [];
  const objectPaths: string[] = [];
  for (const raw of added) {
    const relativePath = raw.endsWith('\u0000changed')
      ? raw.slice(0, -'\u0000changed'.length)
      : raw;
    if (raw.endsWith('\u0000changed')) {
      problems.push(`${relativePath}（内容已变）`);
      continue;
    }
    if (relativePath === 'index') {
      continue;
    }
    if (relativePath === 'COMMIT_EDITMSG') {
      const verdict = await inspectCommitMessage(join(gitDir, relativePath), trace);
      if (verdict !== null) {
        problems.push(verdict);
      }
      continue;
    }
    if (relativePath.startsWith('objects/')) {
      objectPaths.push(relativePath);
      continue;
    }
    problems.push(`${relativePath}（外部新增）`);
  }

  // 只要 index 文件仍在，就核对它的逻辑内容。
  const indexVerdict = await inspectIndex(root, gitDir, trace);
  if (indexVerdict !== null) {
    problems.push(indexVerdict);
  }

  problems.push(...(await inspectLooseObjects(gitDir, objectPaths, trace)));
  return problems;
}

/** `COMMIT_EDITMSG` 只允许是本轮提交说明；内容不等同 → 不可归属。 */
async function inspectCommitMessage(path: string, trace: InitTrace): Promise<string | null> {
  if (trace.commitMessage === null) {
    return 'COMMIT_EDITMSG（本轮没有提交说明可比对）';
  }
  try {
    const text = (await readFile(path, 'utf8')).replace(/\r\n/g, '\n');
    if (text.trimEnd() !== trace.commitMessage.trimEnd()) {
      return 'COMMIT_EDITMSG（内容不属于本轮提交）';
    }
    return null;
  } catch {
    return 'COMMIT_EDITMSG（无法读取）';
  }
}

/**
 * 索引逻辑核对。`index` 不存在 = 从没 stage 过，没有可丢失的暂存内容；
 * 存在就必须每条都能对上本轮的路径与 blob OID。
 */
async function inspectIndex(
  root: string,
  gitDir: string,
  trace: InitTrace,
): Promise<string | null> {
  if (!(await pathExists(join(gitDir, 'index')))) {
    return null;
  }
  let stdout: string;
  try {
    const result = await runGit(root, ['--git-dir', gitDir, 'ls-files', '--stage', '-z']);
    if (result.exitCode !== 0) {
      return `index（无法读取：git 退出码 ${String(result.exitCode)}）`;
    }
    stdout = result.stdout;
  } catch {
    return 'index（无法调用 Git 核对）';
  }

  for (const record of stdout.split('\u0000')) {
    if (record === '') {
      continue;
    }
    const tab = record.indexOf('\t');
    if (tab < 0) {
      return 'index（条目形态无法解析）';
    }
    const meta = record.slice(0, tab).split(' ');
    const path = record.slice(tab + 1);
    const [mode, oid, stage] = meta;
    if (mode !== '100644' || stage !== '0' || oid === undefined) {
      return `index（${path} 的模式/阶段无法归属本轮）`;
    }
    const expected = trace.staged.get(path);
    if (expected === undefined) {
      return `index（含本次初始化之外的暂存条目：${path}）`;
    }
    const wanted = oid.length === 40 ? expected.sha1 : oid.length === 64 ? expected.sha256 : null;
    if (wanted === null || oid !== wanted) {
      return `index（${path} 的对象 OID 不属于本轮内容）`;
    }
  }
  return null;
}

/** 逐个解压宽松对象，核对「对象内容 ↔ 文件名」，再核对类型与引用归属。 */
async function inspectLooseObjects(
  gitDir: string,
  objectPaths: readonly string[],
  trace: InitTrace,
): Promise<string[]> {
  const problems: string[] = [];
  const expectedBlobs = new Set<string>();
  for (const expectation of trace.staged.values()) {
    expectedBlobs.add(expectation.sha1);
    expectedBlobs.add(expectation.sha256);
  }
  const trees = new Map<string, Buffer>();

  for (const relativePath of objectPaths) {
    const matched = /^objects\/([0-9a-f]{2})\/([0-9a-f]{38}|[0-9a-f]{62})$/.exec(relativePath);
    if (matched === null) {
      problems.push(`${relativePath}（不是可识别的松散对象）`);
      continue;
    }
    const oid = `${matched[1] ?? ''}${matched[2] ?? ''}`;
    const algorithm = matched[2]?.length === 38 ? 'sha1' : 'sha256';
    let raw: Buffer;
    try {
      raw = inflateSync(await readFile(join(gitDir, ...relativePath.split('/'))));
    } catch {
      problems.push(`${relativePath}（无法解压核对）`);
      continue;
    }
    const nul = raw.indexOf(0);
    if (nul < 0) {
      problems.push(`${relativePath}（对象头损坏）`);
      continue;
    }
    const header = raw.subarray(0, nul).toString('utf8');
    const typed = /^(blob|tree) (\d+)$/.exec(header);
    const body = raw.subarray(nul + 1);
    if (typed === null || Number(typed[2]) !== body.length) {
      problems.push(`${relativePath}（对象类型/大小不可归属本轮）`);
      continue;
    }
    if (createHash(algorithm).update(raw).digest('hex') !== oid) {
      problems.push(`${relativePath}（对象内容与文件名不一致）`);
      continue;
    }
    if (typed[1] === 'blob') {
      if (!expectedBlobs.has(oid)) {
        problems.push(`${relativePath}（对象内容不属于本次初始化）`);
      }
      continue;
    }
    trees.set(oid, Buffer.from(body));
  }

  for (const [oid, body] of trees) {
    const size = oid.length / 2;
    if (size !== 20 && size !== 32) {
      problems.push(`objects/${oid.slice(0, 2)}/${oid.slice(2)}（树的对象格式无法识别）`);
      continue;
    }
    const children = parseTreeObjectIds(body, size);
    if (children === null) {
      problems.push(`objects/${oid.slice(0, 2)}/${oid.slice(2)}（树内容无法解析）`);
      continue;
    }
    for (const child of children) {
      if (expectedBlobs.has(child) || trees.has(child)) {
        continue;
      }
      problems.push(
        `objects/${oid.slice(0, 2)}/${oid.slice(2)}（树引用了无法归属的对象 ${child}）`,
      );
      break;
    }
  }
  return problems;
}

/** 解析 tree 对象正文里的子对象 OID（含子树）；格式不对返回 null。 */
function parseTreeObjectIds(body: Buffer, hashLength: number): string[] | null {
  const ids: string[] = [];
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    const nul = body.indexOf(0, offset);
    if (space < 0 || nul < 0 || space > nul) {
      return null;
    }
    const hashStart = nul + 1;
    const hashEnd = hashStart + hashLength;
    if (hashEnd > body.length) {
      return null;
    }
    ids.push(body.subarray(hashStart, hashEnd).toString('hex'));
    offset = hashEnd;
  }
  return ids;
}

/** 规范化提交说明：与 `gitCommit` 写进 `COMMIT_EDITMSG` 的字节形态一致。 */
function normalizeCommitMessage(message: string): string {
  return `${message.replace(/\r\n/g, '\n').replace(/\n*$/, '')}\n`;
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Git blob OID：`<algo>= H("blob <size>\\0<content>")`。 */
function gitBlobOid(algorithm: 'sha1' | 'sha256', bytes: Buffer): string {
  return createHash(algorithm)
    .update(`blob ${String(bytes.length)}\0`)
    .update(bytes)
    .digest('hex');
}

async function gitDirMatchesIdentity(gitDir: string, proof: GitDirProof): Promise<boolean> {
  try {
    const info = await stat(gitDir);
    return (
      info.dev === proof.dev && info.ino === proof.ino && info.birthtimeMs === proof.birthtimeMs
    );
  } catch {
    return false;
  }
}

/** 记录一次写入：路径 + 当时的 SHA-256（回滚前复算，防止删掉被替换过的对象）。 */
async function rememberWritten(trace: InitTrace, absolute: string): Promise<void> {
  trace.written.push({ path: absolute, sha256: await sha256File(absolute) });
}

/** 文件仍是我们写下的那份内容才允许删除。 */
async function fileMatchesHash(path: string, expected: string): Promise<boolean> {
  try {
    return (await sha256File(path)) === expected;
  } catch {
    return false;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** 把「保留现场」的原因追加到信封 `stderrTail`（仅 env 分支有该字段）。 */
function withRollbackNotes(failure: CliFailure, notes: readonly string[]): CliFailure {
  if (notes.length === 0 || failure.errorKind !== 'env') {
    return failure;
  }
  const previous = failure.params.stderrTail ?? '';
  const appended = [previous, ...notes].filter((line) => line !== '').join('\n');
  return { ...failure, params: { ...failure.params, stderrTail: tailOf(appended) } };
}

/** 把异常映射到 §3.4 的 errorKind（§5.1：`git init` 失败是 `env`）。 */
function failureForInitError(error: unknown): CliFailure {
  if (error instanceof InitError) {
    return error.stage.startsWith('git')
      ? envError({ reason: gitReason(error), stderrTail: error.message })
      : internalError('init');
  }

  // `GitServiceError`（`errors.ts` 的鸭子判定：带 `reason` + `exitCode` + `command`）。
  const git = gitFailureOf(error);
  if (git !== null) {
    // 随包 Git 不可用时 git 根本没启动，stderr 为空；把错误自身的说明带进信封，
    // 桌面才能区分「安装包组件坏了」和「机器上缺 Git」两种提示。
    const detail = git.stderr.trim() === '' ? errorMessage(error) : git.stderr;
    return envError({ reason: gitReasonFromStderr(detail), stderrTail: tailOf(detail) });
  }

  const code = fsErrorCode(error);
  if (code === 'ENOSPC') {
    return envError({ reason: 'disk-full' });
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return envError({ reason: 'permission-denied' });
  }
  if (code !== null) {
    return envError({ reason: 'io-error', stderrTail: errorMessage(error) });
  }

  return internalError('init');
}

/** `InitError` 的阶段名 → §3.4 封闭集合里的 `reason`。 */
function gitReason(error: InitError): string {
  return error.message.includes('index.lock') ? 'git-index-locked' : 'git-nonzero';
}

/** stderr 里出现 `index.lock` 就是锁冲突，其余非零退出统一记 `git-nonzero`。 */
function gitReasonFromStderr(stderr: string): string {
  return stderr.includes('index.lock') ? 'git-index-locked' : 'git-nonzero';
}

/** 取 `GitServiceError` 的 reason/stderr，不 `instanceof`（避免跨 ESM 副本的类身份问题）。 */
function gitFailureOf(error: unknown): { reason: string; stderr: string } | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  if (!('reason' in error) || typeof error.reason !== 'string') {
    return null;
  }
  // `ProjectFileError` 也有 `reason`：靠 `exitCode` + `command` 两件套把它排除掉。
  if (!('command' in error) || !('exitCode' in error)) {
    return null;
  }
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
  return { reason: error.reason, stderr };
}

/** stderr 尾巴（§3.4 的 `stderrTail`：够定位，又不至于把整屏日志塞进 JSON）。 */
function tailOf(text: string): string {
  const normalized = text.trim();
  return normalized.length <= 2000 ? normalized : normalized.slice(-2000);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 取 Node IO 错误的 `code`（不 `as`，让编译器证明收窄）。 */
function fsErrorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return null;
  }
  return typeof error.code === 'string' ? error.code : null;
}

/** 文件是否已存在（原件按内容寻址，重复导入不该再复制一次）。 */
async function existsFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Windows 的 `\` → POSIX 的 `/`（§5.1 值里的路径一律 POSIX）。 */
function toPosixPath(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}
