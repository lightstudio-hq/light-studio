/**
 * 参数解析（skill-commands.md §3.1 / §5）。
 *
 * 为什么手写而不是用 `commander`：`packages.md` §5.12 把第三方依赖写成 `commander`，
 * 但 `toolchain.md` §4.2 的内核运行时依赖白名单里没有它——两份冻结文档互相矛盾，
 * 加依赖要开 ADR（AGENTS.md §4「加依赖」）。本实现因此**零第三方依赖**，把冲突写成
 * 手记里的待拍板项，而不是自己选一边。
 *
 * 解析分两步，顺序不能反：
 * 1. `tokenize` 只切词并识别「这是哪个命令的哪个选项」，不判值；
 * 2. `parseInvocation` 按 §3.1/§5 的每行规则逐条判值，失败一律造 `usage` 错误，
 *    载荷固定 `{ arg, expected, received }`（§3.4）。
 *
 * `--help` / `--version` 在判值之前短路（契约说它们是唯二打纯文本到 stdout 的调用）。
 */

import { isAbsolute, resolve } from 'node:path';

import { zId, zLocale } from '@psb/core-schema';
import type { DiagnosticCategory } from '@psb/core-schema';
import { findRule, type RuleId } from '@psb/checks';

import { usageError, type CliFailure } from './errors.js';

/**
 * 业务命令：既有 5 条 + 会话锁组 + ADR-0037 的 13 条内容与结构命令
 * （`content` 6 个动作路径、`link set`、`export`）。
 */
export type CommandName =
  | 'init'
  | 'check'
  | 'build'
  | 'publish'
  | 'verify'
  | 'session'
  | 'content'
  | 'link'
  | 'export'
  | 'deploy-check'
  | 'mcp'
  | 'proto';

/** `psb session` 的四个动作。 */
export type SessionAction = 'begin' | 'status' | 'end' | 'force-unlock';

/** `psb proto` 的四个动作（ADR-0113）。 */
export type ProtoAction = 'init' | 'check' | 'promote' | 'clone-block';

/** `psb content` 的第一级动作（ADR-0037 §2.3）。 */
export type ContentAction = 'list' | 'show' | 'work' | 'collection' | 'hide' | 'restore';

/** `content work|collection` 的第二级动作；list/show/hide/restore 到第一级为止。 */
export type ContentEntityAction = 'create' | 'delete';

/** 内容实体的目录类型（①②用四值；⑪⑫ hide/restore 不含 series，见 ADR-0037 §2.3）。 */
export type ContentKind = 'work' | 'collection' | 'page' | 'series';

/** hide / restore 的类型枚举（ADR-0037 ⑪）。 */
export type HideKind = 'work' | 'collection' | 'page';

/**
 * `content` 命令的规范动作路径（信封 `command` 字段与提交 subject 的命令名）。
 * 例如 `content work create` 是三个 argv 词、一个动作。
 */
export type ContentActionPath =
  | 'list'
  | 'show'
  | 'hide'
  | 'restore'
  | 'work create'
  | 'work delete'
  | 'collection create'
  | 'collection delete';

/** `psb link set` 的四种模式（ADR-0037 ⑦⑧⑨⑩）。 */
export type LinkMode = 'work' | 'collection' | 'nav' | 'page';

export const DEPLOY_CHECK_PLATFORMS = [
  'generic',
  'cloudflare-pages',
  'github-pages',
  'alibaba-oss',
  'tencent-cos',
] as const;

export type DeployCheckPlatform = (typeof DEPLOY_CHECK_PLATFORMS)[number];

export interface DeployCheckArgs {
  readonly platform: DeployCheckPlatform;
  readonly url?: string;
  readonly basePath?: string;
  readonly timeoutMs: number;
}

export interface McpArgs {
  readonly followActive: boolean;
}

export interface ProtoArgs {
  readonly action: ProtoAction;
  readonly id?: string;
  readonly title?: string;
  readonly pageKinds?: readonly string[];
  readonly html?: string;
  readonly css?: string;
  readonly script?: string;
  readonly autoFix?: boolean;
  readonly visual?: boolean;
  readonly blockId?: string;
  readonly version?: string;
  readonly addToPageId?: string;
  readonly dryRun?: boolean;
  readonly fromBlockId?: string;
  readonly familyId?: string;
}
/** §3.1 的四级检查时机（与 `core-schema` 的 `DiagnosticCategory` 同值）。 */
export const CHECK_LEVELS: readonly DiagnosticCategory[] = [
  'save',
  'relation',
  'source',
  'publish',
];

export interface GlobalArgs {
  /** 已解析成绝对路径（§3.1：`--root` 必须是绝对路径）。 */
  readonly root: string;
  readonly session?: string;
  readonly waitSeconds: number;
  /** `--no-commit`；只在 init / build / publish 上合法。 */
  readonly noCommit: boolean;
  readonly quiet: boolean;
}

export interface InitArgs {
  readonly name?: string;
  readonly author: string;
  readonly sourceLocale: string;
  readonly locales: readonly string[];
  readonly preset: string;
  /**
   * 用户是否显式传了 `--preset`。
   *
   * 冻结契约仍列这个参数，但现行 v2 项目不再写 `site.preset`；init 用它决定是否
   * 在 stderr 说一句「已忽略」，不改变解析结果。
   */
  readonly presetExplicit?: boolean;
  readonly siteTemplate?: string;
  readonly assetsDir?: string;
}

export interface CheckArgs {
  readonly levels: readonly DiagnosticCategory[];
  readonly only: readonly string[];
  readonly assertWritable: boolean;
}

export interface BuildArgs {
  readonly locales: readonly string[];
  readonly preview: boolean;
  readonly allowPartial: boolean;
}

export interface PublishExclude {
  readonly kind: 'page' | 'work';
  readonly id: string;
}

export interface PublishArgs {
  readonly locales: readonly string[];
  readonly excludes: readonly PublishExclude[];
}

export interface SessionArgs {
  readonly action: SessionAction;
  readonly task?: string;
  readonly assertWritable: boolean;
  readonly ackIChecked: boolean;
  readonly reason?: string;
}

/** ① `content list`（ADR-0037 §2.3 ①）。 */
export interface ContentListArgs {
  readonly type?: ContentKind;
  readonly limit: number;
  readonly cursor?: string;
}

/** ② `content show`。 */
export interface ContentShowArgs {
  readonly type: ContentKind;
  readonly id: string;
}

/** ③ `content work create`。 */
export interface WorkCreateArgs {
  readonly collection: string;
  readonly assets?: readonly string[];
}

/** ④⑥ `content work delete` / `content collection delete` 共用。 */
export interface EntityDeleteArgs {
  readonly id: string;
}

/** ⑤ `content collection create`。 */
export interface CollectionCreateArgs {
  readonly parent?: string;
}

/** ⑪⑫ `content hide` / `content restore` 共用。 */
export interface ContentHideArgs {
  readonly type: HideKind;
  readonly id: string;
}

/** ⑦⑧⑨⑩ `link set` 的四模式参数；`mode` 由出现的目标选项唯一决定。 */
export interface LinkSetArgs {
  readonly mode: LinkMode;
  readonly work?: string;
  readonly collection?: string;
  readonly parent?: string;
  readonly page?: string;
  readonly slot?: number;
  readonly modules?: string;
}

/** ⑬ `export`。 */
export interface ExportArgs {
  readonly out: string;
}

/** `content` 一条调用解析后的完整参数；载荷按 `action` 二选一。 */
export interface ContentArgs {
  readonly action: ContentActionPath;
  readonly list?: ContentListArgs;
  readonly show?: ContentShowArgs;
  readonly workCreate?: WorkCreateArgs;
  readonly workDelete?: EntityDeleteArgs;
  readonly collectionCreate?: CollectionCreateArgs;
  readonly collectionDelete?: EntityDeleteArgs;
  readonly hide?: ContentHideArgs;
  readonly restore?: ContentHideArgs;
}

export interface Invocation {
  readonly command: CommandName;
  readonly sessionAction?: SessionAction;
  readonly global: GlobalArgs;
  readonly init?: InitArgs;
  readonly check?: CheckArgs;
  readonly build?: BuildArgs;
  readonly publish?: PublishArgs;
  readonly session?: SessionArgs;
  readonly content?: ContentArgs;
  readonly link?: LinkSetArgs;
  readonly export?: ExportArgs;
  readonly deployCheck?: DeployCheckArgs;
  readonly mcp?: McpArgs;
  readonly proto?: ProtoArgs;
  /** 规范化后的命令名，用于信封的 `command` 字段（如 `session begin`）。 */
  readonly commandLabel: string;
}

export interface ParseOutcome {
  readonly help: boolean;
  readonly version: boolean;
  /** 帮助/版本之外的正常调用。 */
  readonly invocation?: Invocation;
}

/* ------------------------------------------------------------------------------------------ */
/* 选项表（§3.1 全局 + §5 逐命令）                                                              */
/* ------------------------------------------------------------------------------------------ */

type OptionKind = 'value' | 'flag';

/** 选项描述：`program.ts` 的 `CommandSpec` 直接复用这张表，避免第二份参数面。 */
export interface OptionSpec {
  readonly name: string;
  readonly kind: OptionKind;
  readonly repeatable?: boolean;
}

export const GLOBAL_OPTIONS: readonly OptionSpec[] = [
  { name: 'root', kind: 'value' },
  { name: 'session', kind: 'value' },
  { name: 'wait', kind: 'value' },
  { name: 'no-commit', kind: 'flag' },
  { name: 'quiet', kind: 'flag' },
  { name: 'help', kind: 'flag' },
  { name: 'version', kind: 'flag' },
];

export const COMMAND_OPTIONS: Readonly<Record<CommandName, readonly OptionSpec[]>> = {
  init: [
    { name: 'name', kind: 'value' },
    { name: 'author', kind: 'value' },
    { name: 'source-locale', kind: 'value' },
    { name: 'locales', kind: 'value' },
    { name: 'preset', kind: 'value' },
    { name: 'site-template', kind: 'value' },
    { name: 'assets', kind: 'value' },
  ],
  check: [
    { name: 'level', kind: 'value', repeatable: true },
    { name: 'only', kind: 'value', repeatable: true },
    { name: 'assert-writable', kind: 'flag' },
  ],
  build: [
    { name: 'locale', kind: 'value', repeatable: true },
    { name: 'preview', kind: 'flag' },
    { name: 'allow-partial', kind: 'flag' },
  ],
  // `--ack-i-checked` 只属于 `session force-unlock`（§4.3 约定 4）；publish 的
  // 选项表在 672d1d3 起误抄了它且从无消费实现（PublishArgs 无字段），Wave 13
  // 汇流拍板后删除——传了就是 usage 拒绝，不再静默无效。
  publish: [
    { name: 'locale', kind: 'value', repeatable: true },
    { name: 'exclude', kind: 'value', repeatable: true },
  ],
  verify: [],
  session: [],
  // `content` 的专属选项按动作路径放 CONTENT_OPTIONS，命令级为空（同 session 的分法）。
  content: [],
  link: [
    { name: 'work', kind: 'value' },
    { name: 'collection', kind: 'value' },
    { name: 'parent', kind: 'value' },
    { name: 'nav', kind: 'flag' },
    { name: 'page', kind: 'value' },
    { name: 'slot', kind: 'value' },
    { name: 'modules', kind: 'value' },
  ],
  export: [{ name: 'out', kind: 'value' }],
  'deploy-check': [
    { name: 'platform', kind: 'value' },
    { name: 'url', kind: 'value' },
    { name: 'base-path', kind: 'value' },
    { name: 'timeout', kind: 'value' },
  ],
  mcp: [{ name: 'follow-active', kind: 'flag' }],
  proto: [],
};

/** `psb content` 各动作路径的专属选项（ADR-0037 §2.3 ①②③④⑤⑥⑪⑫）。 */
export const CONTENT_OPTIONS: Readonly<Record<ContentActionPath, readonly OptionSpec[]>> = {
  list: [
    { name: 'type', kind: 'value' },
    { name: 'limit', kind: 'value' },
    { name: 'cursor', kind: 'value' },
  ],
  show: [
    { name: 'type', kind: 'value' },
    { name: 'id', kind: 'value' },
  ],
  hide: [
    { name: 'type', kind: 'value' },
    { name: 'id', kind: 'value' },
  ],
  restore: [
    { name: 'type', kind: 'value' },
    { name: 'id', kind: 'value' },
  ],
  'work create': [
    { name: 'collection', kind: 'value' },
    { name: 'assets', kind: 'value' },
  ],
  'work delete': [{ name: 'id', kind: 'value' }],
  'collection create': [{ name: 'parent', kind: 'value' }],
  'collection delete': [{ name: 'id', kind: 'value' }],
};

export const SESSION_OPTIONS: Readonly<Record<SessionAction, readonly OptionSpec[]>> = {
  begin: [{ name: 'task', kind: 'value' }],
  status: [{ name: 'assert-writable', kind: 'flag' }],
  end: [],
  'force-unlock': [
    { name: 'ack-i-checked', kind: 'flag' },
    { name: 'reason', kind: 'value' },
  ],
};

export const PROTO_OPTIONS: Readonly<Record<ProtoAction, readonly OptionSpec[]>> = {
  init: [
    { name: 'id', kind: 'value' },
    { name: 'title', kind: 'value' },
    { name: 'page-kind', kind: 'value' },
    { name: 'html', kind: 'value' },
    { name: 'css', kind: 'value' },
    { name: 'script', kind: 'value' },
  ],
  check: [
    { name: 'id', kind: 'value' },
    { name: 'auto-fix', kind: 'flag' },
    { name: 'visual', kind: 'flag' },
  ],
  promote: [
    { name: 'id', kind: 'value' },
    { name: 'block-id', kind: 'value' },
    { name: 'version', kind: 'value' },
    { name: 'add-to-page', kind: 'value' },
    { name: 'dry-run', kind: 'flag' },
  ],
  'clone-block': [
    { name: 'from', kind: 'value' },
    { name: 'id', kind: 'value' },
    { name: 'family', kind: 'value' },
    { name: 'version', kind: 'value' },
    { name: 'title', kind: 'value' },
  ],
};

export const COMMAND_NAMES: readonly CommandName[] = [
  'init',
  'check',
  'build',
  'publish',
  'verify',
  'session',
  'content',
  'link',
  'export',
  'deploy-check',
  'mcp',
  'proto',
];

export const SESSION_ACTIONS: readonly SessionAction[] = ['begin', 'status', 'end', 'force-unlock'];

export const PROTO_ACTIONS: readonly ProtoAction[] = ['init', 'check', 'promote', 'clone-block'];

export const CONTENT_ACTIONS: readonly ContentAction[] = [
  'list',
  'show',
  'work',
  'collection',
  'hide',
  'restore',
];

export const CONTENT_ENTITY_ACTIONS: readonly ContentEntityAction[] = ['create', 'delete'];

export const CONTENT_KINDS: readonly ContentKind[] = ['work', 'collection', 'page', 'series'];

export const HIDE_KINDS: readonly HideKind[] = ['work', 'collection', 'page'];

/** `link` 的子命令；v1 只有 `set`（ADR-0037 §2.3 ⑦–⑩）。 */
export const LINK_ACTIONS = ['set'] as const;
export type LinkAction = (typeof LINK_ACTIONS)[number];

/** `link set` 允许的目标选项全集（越出本模式的选项在判值期按 usage 拒绝）。 */
export const LINK_OPTIONS: readonly OptionSpec[] = COMMAND_OPTIONS.link;

/* ------------------------------------------------------------------------------------------ */
/* 切词                                                                                        */
/* ------------------------------------------------------------------------------------------ */

interface RawTokens {
  readonly command: string;
  readonly subcommand: string | undefined;
  /** `content` 的第二级动作（`work create` 的 `create`）；其余命令恒为 undefined。 */
  readonly sub2: string | undefined;
  readonly values: ReadonlyMap<string, readonly string[]>;
  readonly flags: ReadonlySet<string>;
}

function isCommandName(value: string): value is CommandName {
  return (COMMAND_NAMES as readonly string[]).includes(value);
}

function isSessionAction(value: string): value is SessionAction {
  return (SESSION_ACTIONS as readonly string[]).includes(value);
}

function isProtoAction(value: string): value is ProtoAction {
  return (PROTO_ACTIONS as readonly string[]).includes(value);
}

function isContentAction(value: string): value is ContentAction {
  return (CONTENT_ACTIONS as readonly string[]).includes(value);
}

function isContentEntityAction(value: string): value is ContentEntityAction {
  return (CONTENT_ENTITY_ACTIONS as readonly string[]).includes(value);
}

/**
 * 取值型的选项后面必须跟一个非选项的值；缺失时报 `usage`（§3.4）。
 *
 * 选项归属三层：全局 → 命令级 → 子命令级（`session <action>` 与
 * `content <path>` 各有一张表）；`link set` 的选项全部挂在命令级一张表上，
 * 越出所选模式的选项在判值期拒绝。
 */
function tokenize(argv: readonly string[]): RawTokens | CliFailure {
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const positional: string[] = [];

  let command: string | undefined;
  let subcommand: string | undefined;
  let sub2: string | undefined;
  let commandSpecs: readonly OptionSpec[] = [];

  const findSpec = (name: string): OptionSpec | undefined => {
    const global = GLOBAL_OPTIONS.find((option) => option.name === name);
    if (global !== undefined) {
      return global;
    }
    const own = commandSpecs.find((option) => option.name === name);
    if (own !== undefined) {
      return own;
    }
    const sessionSpec =
      command === 'session' ? SESSION_OPTIONS[subcommand as SessionAction] : undefined;
    const found = sessionSpec?.find((option) => option.name === name);
    if (found !== undefined) {
      return found;
    }
    const protoSpec = command === 'proto' ? PROTO_OPTIONS[subcommand as ProtoAction] : undefined;
    const protoFound = protoSpec?.find((option) => option.name === name);
    if (protoFound !== undefined) {
      return protoFound;
    }
    const contentSpec =
      command === 'content' && subcommand !== undefined
        ? CONTENT_OPTIONS[contentActionPathOf(subcommand, sub2) as ContentActionPath]
        : undefined;
    return contentSpec?.find((option) => option.name === name);
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? '';
    if (token.startsWith('--')) {
      const name = token.slice(2);
      if (name === '' || name.includes('=')) {
        return usageError({ arg: token, expected: '--<kebab-case> [value]', received: token });
      }
      const spec = findSpec(name);
      if (spec === undefined) {
        return usageError({
          arg: token,
          expected: '本命令声明的选项之一（skill-commands.md §3.1 / §5）',
          received: token,
        });
      }
      if (spec.kind === 'flag') {
        if (flags.has(name)) {
          return usageError({ arg: token, expected: '最多出现一次', received: token });
        }
        flags.add(name);
        continue;
      }
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        return usageError({ arg: token, expected: '一个值', received: next ?? '' });
      }
      index += 1;
      const bucket = values.get(name) ?? [];
      if (spec.repeatable !== true && bucket.length > 0) {
        return usageError({ arg: token, expected: '最多出现一次', received: token });
      }
      bucket.push(next);
      values.set(name, bucket);
      continue;
    }

    positional.push(token);
    if (command === undefined) {
      command = token;
      if (!isCommandName(token)) {
        return usageError({
          arg: 'command',
          expected:
            'init | check | build | publish | verify | session | content | link | export | deploy-check | mcp | proto',
          received: token,
        });
      }
      commandSpecs = COMMAND_OPTIONS[token];
      continue;
    }
    if (subcommand === undefined) {
      if (command === 'session') {
        if (!isSessionAction(token)) {
          return usageError({
            arg: 'session 的子命令',
            expected: 'begin | status | end | force-unlock',
            received: token,
          });
        }
        subcommand = token;
        continue;
      }
      if (command === 'content') {
        if (!isContentAction(token)) {
          return usageError({
            arg: 'content 的子命令',
            expected: 'list | show | work | collection | hide | restore',
            received: token,
          });
        }
        subcommand = token;
        continue;
      }
      if (command === 'link') {
        if (!(LINK_ACTIONS as readonly string[]).includes(token)) {
          return usageError({ arg: 'link 的子命令', expected: 'set', received: token });
        }
        subcommand = token;
        continue;
      }
      if (command === 'proto') {
        if (!isProtoAction(token)) {
          return usageError({
            arg: 'proto 的子命令',
            expected: 'init | check | promote | clone-block',
            received: token,
          });
        }
        subcommand = token;
        continue;
      }
      return usageError({ arg: `多余的位置参数`, expected: '无', received: token });
    }
    if (command === 'content' && sub2 === undefined && isContentEntityActionWorthy(subcommand)) {
      if (!isContentEntityAction(token)) {
        return usageError({
          arg: `content ${subcommand} 的子命令`,
          expected: 'create | delete',
          received: token,
        });
      }
      sub2 = token;
      continue;
    }
    return usageError({ arg: `多余的位置参数`, expected: '无', received: token });
  }

  if (command === undefined) {
    return usageError({
      arg: 'command',
      expected:
        'init | check | build | publish | verify | session | content | link | export | deploy-check | mcp | proto',
      received: '',
    });
  }
  if (command === 'proto' && subcommand === undefined) {
    return usageError({
      arg: 'proto 的子命令',
      expected: 'init | check | promote | clone-block',
      received: '',
    });
  }
  // `content work|collection` 必须落到第二级动作；只写 `psb content work` 不构成调用。
  if (command === 'content' && isContentEntityActionWorthy(subcommand) && sub2 === undefined) {
    return usageError({
      arg: `content ${subcommand} 的子命令`,
      expected: 'create | delete',
      received: '',
    });
  }

  return { command, subcommand, sub2, values, flags };
}

/** `work` / `collection` 还有第二级动作；list/show/hide/restore 到此为止。 */
function isContentEntityActionWorthy(action: string | undefined): boolean {
  return action === 'work' || action === 'collection';
}

/** 由两级子命令拼出规范动作路径（tokenizer 判值前的选项查表也用它）。 */
function contentActionPathOf(sub1: string, sub2: string | undefined): string {
  return sub2 === undefined ? sub1 : `${sub1} ${sub2}`;
}

/* ------------------------------------------------------------------------------------------ */
/* 判值                                                                                        */
/* ------------------------------------------------------------------------------------------ */

/** 单个值：取最后一次（非重复选项已由切词阶段挡住重复）。 */
function single(tokens: RawTokens, name: string): string | undefined {
  const bucket = tokens.values.get(name);
  return bucket?.[0];
}

function repeated(tokens: RawTokens, name: string): readonly string[] {
  return tokens.values.get(name) ?? [];
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** `--root`：绝对化 + 单段长度预算 + Windows 保留名（§3.1）。 */
function parseRoot(raw: string | undefined, cwd: string): string | CliFailure {
  if (raw === undefined) {
    return resolve(cwd);
  }
  if (raw.trim() === '') {
    return usageError({ arg: '--root', expected: '非空路径', received: raw });
  }
  const absolute = isAbsolute(raw) ? raw : resolve(cwd, raw);
  if (absolute.length > 240) {
    return usageError({ arg: '--root', expected: '路径长度 ≤ 240', received: absolute });
  }
  for (const segment of absolute.replaceAll('\\', '/').split('/')) {
    if (WINDOWS_RESERVED.test(segment)) {
      return usageError({
        arg: '--root',
        expected: '不含 Windows 保留名（con / prn / aux / nul / com1-9 / lpt1-9）',
        received: segment,
      });
    }
  }
  return absolute;
}

function parseSessionId(
  raw: string | undefined,
  arg = '--session',
): string | undefined | CliFailure {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = zId.safeParse(raw);
  if (!parsed.success) {
    return usageError({ arg, expected: '26 位大写 ULID', received: raw });
  }
  return parsed.data;
}

/**
 * §3.1：`--session` 的默认值是环境变量 `PSB_SESSION_ID`。
 *
 * 只有「命令行没给」时才看环境：命令行已给（哪怕是空串）就以命令行为准，
 * 这样用户可以显式覆盖一个坏掉的环境变量，而不是被它卡死。
 */
function sessionFromEnv(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const raw = env['PSB_SESSION_ID'];
  return raw === undefined || raw === '' ? undefined : raw;
}

function parseWait(raw: string | undefined): number | CliFailure {
  if (raw === undefined) {
    return 0;
  }
  if (!/^\d+$/.test(raw)) {
    return usageError({ arg: '--wait', expected: '整数 0–300', received: raw });
  }
  const value = Number.parseInt(raw, 10);
  if (value < 0 || value > 300) {
    return usageError({ arg: '--wait', expected: '整数 0–300', received: raw });
  }
  return value;
}

function parseLocaleValue(arg: string, raw: string): string | CliFailure {
  const parsed = zLocale.safeParse(raw);
  if (!parsed.success) {
    return usageError({ arg, expected: 'BCP 47 语言标签（如 zh-CN / en）', received: raw });
  }
  return parsed.data;
}

function isFailure(value: unknown): value is CliFailure {
  return typeof value === 'object' && value !== null && 'errorKind' in value;
}

function parseGlobal(
  tokens: RawTokens,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): GlobalArgs | CliFailure {
  const root = parseRoot(single(tokens, 'root'), cwd);
  if (isFailure(root)) {
    return root;
  }
  const explicitSession = single(tokens, 'session');
  const session = parseSessionId(
    explicitSession ?? sessionFromEnv(env),
    explicitSession === undefined ? 'PSB_SESSION_ID' : '--session',
  );
  if (isFailure(session)) {
    return session;
  }
  const waitSeconds = parseWait(single(tokens, 'wait'));
  if (isFailure(waitSeconds)) {
    return waitSeconds;
  }
  return {
    root,
    ...(session === undefined ? {} : { session }),
    waitSeconds,
    noCommit: tokens.flags.has('no-commit'),
    quiet: tokens.flags.has('quiet'),
  };
}

function parseInit(tokens: RawTokens): InitArgs | CliFailure {
  const name = single(tokens, 'name');
  if (name !== undefined) {
    if (name.trim() === '') {
      return usageError({ arg: '--name', expected: '非空文本', received: name });
    }
    if (name.endsWith('.') || name.endsWith(' ')) {
      return usageError({ arg: '--name', expected: '不得以 `.` 或空格结尾', received: name });
    }
  }

  const sourceRaw = single(tokens, 'source-locale') ?? 'zh';
  const sourceLocale = parseLocaleValue('--source-locale', sourceRaw);
  if (isFailure(sourceLocale)) {
    return sourceLocale;
  }

  const localesRaw = single(tokens, 'locales');
  const locales: string[] = [];
  if (localesRaw !== undefined) {
    for (const part of localesRaw.split(',')) {
      const locale = parseLocaleValue('--locales', part.trim());
      if (isFailure(locale)) {
        return locale;
      }
      if (!locales.includes(locale)) {
        locales.push(locale);
      }
    }
    if (!locales.includes(sourceLocale)) {
      return usageError({
        arg: '--locales',
        expected: `必须包含 --source-locale（${sourceLocale}）`,
        received: localesRaw,
      });
    }
  } else {
    locales.push(sourceLocale);
  }

  const presetRaw = single(tokens, 'preset');
  const preset = presetRaw ?? 'default';
  if (!/^[a-z0-9-]+$/.test(preset)) {
    return usageError({ arg: '--preset', expected: '匹配 [a-z0-9-]+', received: preset });
  }

  const siteTemplate = single(tokens, 'site-template');
  if (siteTemplate !== undefined && !/^[a-z0-9-]+$/.test(siteTemplate)) {
    return usageError({
      arg: '--site-template',
      expected: '匹配 [a-z0-9-]+',
      received: siteTemplate,
    });
  }
  const assetsDir = single(tokens, 'assets');
  return {
    ...(name === undefined ? {} : { name }),
    author: single(tokens, 'author') ?? '',
    sourceLocale,
    locales,
    preset,
    ...(presetRaw === undefined ? {} : { presetExplicit: true }),
    ...(siteTemplate === undefined ? {} : { siteTemplate }),
    ...(assetsDir === undefined ? {} : { assetsDir }),
  };
}

function parseCheck(tokens: RawTokens, command: CommandName): CheckArgs | CliFailure {
  const levels: DiagnosticCategory[] = [];
  for (const raw of repeated(tokens, 'level')) {
    if (!(CHECK_LEVELS as readonly string[]).includes(raw)) {
      return usageError({
        arg: '--level',
        expected: 'save | relation | source | publish',
        received: raw,
      });
    }
    const level = raw as DiagnosticCategory;
    if (!levels.includes(level)) {
      levels.push(level);
    }
  }

  const only: string[] = [];
  for (const raw of repeated(tokens, 'only')) {
    // 先按形状挡，再查表：`findRule` 的入参是 `RuleId` 联合，形状不对时不能先断言。
    if (!/^CHK-(0[1-9]|1[0-2])$/u.test(raw) || findRule(raw as RuleId) === undefined) {
      return usageError({
        arg: '--only',
        expected: 'checks.md §3 里存在的 CHK-01…CHK-12',
        received: raw,
      });
    }
    if (!only.includes(raw)) {
      only.push(raw);
    }
  }

  // `verify` 是 `check --level publish` 的纯别名（§2.1）：参数面与默认值必须一致。
  if (command === 'verify') {
    return { levels: ['publish'], only, assertWritable: false };
  }

  return {
    levels: levels.length > 0 ? levels : ['save', 'relation', 'source'],
    only,
    assertWritable: tokens.flags.has('assert-writable'),
  };
}

function parseBuild(tokens: RawTokens): BuildArgs | CliFailure {
  const locales: string[] = [];
  for (const raw of repeated(tokens, 'locale')) {
    const locale = parseLocaleValue('--locale', raw);
    if (isFailure(locale)) {
      return locale;
    }
    if (!locales.includes(locale)) {
      locales.push(locale);
    }
  }
  return {
    locales,
    preview: tokens.flags.has('preview'),
    allowPartial: tokens.flags.has('allow-partial'),
  };
}

function parsePublish(tokens: RawTokens): PublishArgs | CliFailure {
  const locales: string[] = [];
  for (const raw of repeated(tokens, 'locale')) {
    const locale = parseLocaleValue('--locale', raw);
    if (isFailure(locale)) {
      return locale;
    }
    if (!locales.includes(locale)) {
      locales.push(locale);
    }
  }

  const excludes: PublishExclude[] = [];
  for (const raw of repeated(tokens, 'exclude')) {
    const match = /^(page|work):(.+)$/.exec(raw);
    if (match === null) {
      return usageError({ arg: '--exclude', expected: '<page|work>:<ULID>', received: raw });
    }
    const id = zId.safeParse(match[2]);
    if (!id.success) {
      return usageError({ arg: '--exclude', expected: '26 位大写 ULID', received: match[2] ?? '' });
    }
    excludes.push({ kind: match[1] as 'page' | 'work', id: id.data });
  }
  return { locales, excludes };
}

function parseSession(tokens: RawTokens): SessionArgs | CliFailure {
  const action = tokens.subcommand;
  if (action === undefined || !isSessionAction(action)) {
    return usageError({
      arg: 'session 的子命令',
      expected: 'begin | status | end | force-unlock',
      received: tokens.subcommand ?? '',
    });
  }
  if (action === 'force-unlock' && !tokens.flags.has('ack-i-checked')) {
    return usageError({
      arg: '--ack-i-checked',
      expected: '必填：人已确认没有其它实例在编辑',
      received: '',
    });
  }
  return {
    action,
    ...(single(tokens, 'task') === undefined ? {} : { task: single(tokens, 'task') as string }),
    assertWritable: tokens.flags.has('assert-writable'),
    ackIChecked: tokens.flags.has('ack-i-checked'),
    ...(single(tokens, 'reason') === undefined
      ? {}
      : { reason: single(tokens, 'reason') as string }),
  };
}

/** —— ADR-0037 §2.3 的 13 条命令判值 —— */

function isContentKind(value: string): value is ContentKind {
  return (CONTENT_KINDS as readonly string[]).includes(value);
}

function isHideKind(value: string): value is HideKind {
  return (HIDE_KINDS as readonly string[]).includes(value);
}

function parseContentKind(arg: string, raw: string): ContentKind | CliFailure {
  if (!isContentKind(raw)) {
    return usageError({ arg, expected: 'work | collection | page | series', received: raw });
  }
  return raw;
}

function parseContentId(arg: string, raw: string): string | CliFailure {
  const parsed = zId.safeParse(raw);
  if (!parsed.success) {
    return usageError({ arg, expected: '26 位大写 ULID', received: raw });
  }
  return parsed.data;
}

function parseContentList(tokens: RawTokens): ContentListArgs | CliFailure {
  const typeRaw = single(tokens, 'type');
  const type = typeRaw === undefined ? undefined : parseContentKind('--type', typeRaw);
  if (isFailure(type)) {
    return type;
  }
  const limitRaw = single(tokens, 'limit');
  let limit = 10;
  if (limitRaw !== undefined) {
    if (!/^\d+$/u.test(limitRaw)) {
      return usageError({ arg: '--limit', expected: '整数 1–50', received: limitRaw });
    }
    limit = Number.parseInt(limitRaw, 10);
    if (limit < 1 || limit > 50) {
      return usageError({ arg: '--limit', expected: '整数 1–50', received: limitRaw });
    }
  }
  const cursor = single(tokens, 'cursor');
  if (cursor !== undefined && cursor.trim() === '') {
    return usageError({ arg: '--cursor', expected: '非空游标', received: cursor });
  }
  return {
    ...(type === undefined ? {} : { type }),
    limit,
    ...(cursor === undefined ? {} : { cursor }),
  };
}

function parseContentShow(tokens: RawTokens): ContentShowArgs | CliFailure {
  const typeRaw = single(tokens, 'type');
  if (typeRaw === undefined) {
    return usageError({
      arg: '--type',
      expected: '必填：work | collection | page | series',
      received: '',
    });
  }
  const type = parseContentKind('--type', typeRaw);
  if (isFailure(type)) {
    return type;
  }
  const idRaw = single(tokens, 'id');
  if (idRaw === undefined) {
    return usageError({ arg: '--id', expected: '必填：26 位大写 ULID', received: '' });
  }
  const id = parseContentId('--id', idRaw);
  if (isFailure(id)) {
    return id;
  }
  return { type, id };
}

function parseWorkCreate(tokens: RawTokens): WorkCreateArgs | CliFailure {
  const collectionRaw = single(tokens, 'collection');
  if (collectionRaw === undefined) {
    return usageError({ arg: '--collection', expected: '必填：26 位大写 ULID', received: '' });
  }
  const collection = parseContentId('--collection', collectionRaw);
  if (isFailure(collection)) {
    return collection;
  }
  const assetsRaw = single(tokens, 'assets');
  if (assetsRaw === undefined) {
    // 数据模型里 Work 必须有图（single 的 assetId / series 的 members min(1)），
    // 「零素材骨架」落不了盘，所以 --assets 实为必填（手记已记待拍板）。
    return usageError({ arg: '--assets', expected: '至少一个素材 id（逗号分隔）', received: '' });
  }
  const assets: string[] = [];
  for (const part of assetsRaw.split(',')) {
    const id = parseContentId('--assets', part.trim());
    if (isFailure(id)) {
      return id;
    }
    assets.push(id);
  }
  return { collection, assets };
}

function parseEntityDelete(tokens: RawTokens, label: string): EntityDeleteArgs | CliFailure {
  const idRaw = single(tokens, 'id');
  if (idRaw === undefined) {
    return usageError({ arg: '--id', expected: `必填：${label} 的 26 位大写 ULID`, received: '' });
  }
  const id = parseContentId('--id', idRaw);
  if (isFailure(id)) {
    return id;
  }
  return { id };
}

function parseCollectionCreate(tokens: RawTokens): CollectionCreateArgs | CliFailure {
  const parentRaw = single(tokens, 'parent');
  if (parentRaw === undefined) {
    return {};
  }
  const parent = parseContentId('--parent', parentRaw);
  if (isFailure(parent)) {
    return parent;
  }
  return { parent };
}

function parseContentHide(tokens: RawTokens): ContentHideArgs | CliFailure {
  const typeRaw = single(tokens, 'type');
  if (typeRaw === undefined) {
    return usageError({ arg: '--type', expected: '必填：work | collection | page', received: '' });
  }
  if (!isHideKind(typeRaw)) {
    return usageError({ arg: '--type', expected: 'work | collection | page', received: typeRaw });
  }
  const idRaw = single(tokens, 'id');
  if (idRaw === undefined) {
    return usageError({ arg: '--id', expected: '必填：26 位大写 ULID', received: '' });
  }
  const id = parseContentId('--id', idRaw);
  if (isFailure(id)) {
    return id;
  }
  return { type: typeRaw, id };
}

/** 某模式不允许再出现的选项（一个调用一个意图，ADR-0037 §2.2 / skill-commands.md §2.3）。 */
const LINK_MODE_FORBIDDEN: Readonly<Record<LinkMode, readonly string[]>> = {
  work: ['parent', 'page', 'slot', 'modules'],
  collection: ['work', 'page', 'slot', 'modules'],
  nav: ['work', 'collection', 'parent', 'modules'],
  page: ['work', 'collection', 'parent', 'slot'],
};

function parseLinkSet(tokens: RawTokens): LinkSetArgs | CliFailure {
  const has = (name: string): boolean => tokens.values.has(name) || tokens.flags.has(name);
  // 模式由出现的目标选项唯一决定；判定顺序固定，保证同一条 argv 只有一种读法。
  let mode: LinkMode;
  if (tokens.values.has('work')) {
    mode = 'work';
  } else if (tokens.values.has('modules')) {
    mode = 'page';
  } else if (tokens.flags.has('nav')) {
    mode = 'nav';
  } else if (tokens.values.has('collection')) {
    mode = 'collection';
  } else if (tokens.values.has('page')) {
    return usageError({
      arg: '--modules',
      expected: 'link set --page 模式必填：JSON 文件路径',
      received: '',
    });
  } else {
    return usageError({
      arg: 'link set 的模式',
      expected:
        '--work <id> --collection <id> | --collection <id> [--parent <id>] | --nav --page <id> --slot <n> | --page <id> --modules <file>',
      received: '',
    });
  }

  for (const name of LINK_MODE_FORBIDDEN[mode]) {
    if (has(name)) {
      return usageError({
        arg: `--${name}`,
        expected: `link set --${mode} 模式不接受 --${name}（一次调用一个意图）`,
        received: `--${name}`,
      });
    }
  }

  const parseId = (name: string): string | CliFailure => {
    const raw = single(tokens, name);
    if (raw === undefined) {
      return usageError({ arg: `--${name}`, expected: '必填：26 位大写 ULID', received: '' });
    }
    return parseContentId(`--${name}`, raw);
  };

  switch (mode) {
    case 'work': {
      const work = parseId('work');
      if (isFailure(work)) {
        return work;
      }
      const collection = parseId('collection');
      if (isFailure(collection)) {
        return collection;
      }
      return { mode, work, collection };
    }
    case 'collection': {
      const collection = parseId('collection');
      if (isFailure(collection)) {
        return collection;
      }
      const parentRaw = single(tokens, 'parent');
      if (parentRaw === undefined) {
        // 省略 --parent = 提到最外层（parentId: null），不是缺参。
        return { mode, collection };
      }
      const parent = parseContentId('--parent', parentRaw);
      if (isFailure(parent)) {
        return parent;
      }
      return { mode, collection, parent };
    }
    case 'nav': {
      const page = parseId('page');
      if (isFailure(page)) {
        return page;
      }
      const slotRaw = single(tokens, 'slot');
      if (slotRaw === undefined) {
        return usageError({ arg: '--slot', expected: '必填：整数（1 起）', received: '' });
      }
      if (!/^\d+$/u.test(slotRaw)) {
        return usageError({ arg: '--slot', expected: '整数（1 起）', received: slotRaw });
      }
      const slot = Number.parseInt(slotRaw, 10);
      if (slot < 1) {
        return usageError({ arg: '--slot', expected: '整数（1 起）', received: slotRaw });
      }
      return { mode, page, slot };
    }
    case 'page': {
      const page = parseId('page');
      if (isFailure(page)) {
        return page;
      }
      const modules = single(tokens, 'modules');
      if (modules === undefined) {
        return usageError({ arg: '--modules', expected: '必填：JSON 文件路径', received: '' });
      }
      return { mode, page, modules };
    }
  }
}

function parseExport(tokens: RawTokens): ExportArgs | CliFailure {
  const out = single(tokens, 'out');
  if (out === undefined || out.trim() === '') {
    return usageError({ arg: '--out', expected: '必填：输出的 zip 路径', received: out ?? '' });
  }
  return { out };
}

function parseDeployCheck(tokens: RawTokens): DeployCheckArgs | CliFailure {
  const platformRaw = single(tokens, 'platform') ?? 'generic';
  if (!(DEPLOY_CHECK_PLATFORMS as readonly string[]).includes(platformRaw)) {
    return usageError({
      arg: '--platform',
      expected: DEPLOY_CHECK_PLATFORMS.join(' | '),
      received: platformRaw,
    });
  }
  const platform = platformRaw as DeployCheckPlatform;
  const urlRaw = single(tokens, 'url');
  let url: string | undefined;
  if (urlRaw !== undefined) {
    const trimmed = urlRaw.trim();
    if (trimmed === '') {
      return usageError({ arg: '--url', expected: '合法的 http 或 https 网址', received: urlRaw });
    }
    url = trimmed;
  }
  const basePathRaw = single(tokens, 'base-path');
  let basePath: string | undefined;
  if (basePathRaw !== undefined) {
    if (/\s|\?|#/u.test(basePathRaw)) {
      return usageError({
        arg: '--base-path',
        expected: '合法子路径（例如 /portfolio-demo，不含空格、? 或 #）',
        received: basePathRaw,
      });
    }
    basePath = basePathRaw;
  }
  const timeoutRaw = single(tokens, 'timeout');
  let timeoutMs = 10_000;
  if (timeoutRaw !== undefined) {
    if (!/^\d+$/u.test(timeoutRaw)) {
      return usageError({
        arg: '--timeout',
        expected: '整数毫秒 1000–60000',
        received: timeoutRaw,
      });
    }
    const parsed = Number.parseInt(timeoutRaw, 10);
    if (parsed < 1000 || parsed > 60_000) {
      return usageError({
        arg: '--timeout',
        expected: '整数毫秒 1000–60000',
        received: timeoutRaw,
      });
    }
    timeoutMs = parsed;
  }
  return {
    platform,
    ...(url === undefined ? {} : { url }),
    ...(basePath === undefined ? {} : { basePath }),
    timeoutMs,
  };
}

function parseProto(tokens: RawTokens, action: ProtoAction): ProtoArgs | CliFailure {
  const id = single(tokens, 'id');
  if (id === undefined || id.trim() === '') {
    return usageError({ arg: '--id', expected: '非空原型 ID', received: id ?? '' });
  }
  switch (action) {
    case 'init': {
      const title = single(tokens, 'title');
      const pageKindRaw = single(tokens, 'page-kind');
      const pageKinds =
        pageKindRaw !== undefined && pageKindRaw.trim() !== ''
          ? pageKindRaw
              .split(',')
              .map((s) => s.trim())
              .filter((s) => s !== '')
          : undefined;
      const html = single(tokens, 'html');
      const css = single(tokens, 'css');
      const script = single(tokens, 'script');
      return {
        action,
        id: id.trim(),
        ...(title === undefined ? {} : { title }),
        ...(pageKinds === undefined ? {} : { pageKinds }),
        ...(html === undefined ? {} : { html }),
        ...(css === undefined ? {} : { css }),
        ...(script === undefined ? {} : { script }),
      };
    }
    case 'check': {
      return {
        action,
        id: id.trim(),
        autoFix: tokens.flags.has('auto-fix'),
        visual: tokens.flags.has('visual'),
      };
    }
    case 'promote': {
      const blockId = single(tokens, 'block-id');
      const version = single(tokens, 'version');
      const addToPageId = single(tokens, 'add-to-page');
      return {
        action,
        id: id.trim(),
        ...(blockId === undefined ? {} : { blockId }),
        ...(version === undefined ? {} : { version }),
        ...(addToPageId === undefined ? {} : { addToPageId }),
        dryRun: tokens.flags.has('dry-run'),
      };
    }
    case 'clone-block': {
      const fromBlockId = single(tokens, 'from');
      if (fromBlockId === undefined || fromBlockId.trim() === '') {
        return usageError({ arg: '--from', expected: '源板块 ID', received: fromBlockId ?? '' });
      }
      const familyId = single(tokens, 'family');
      const version = single(tokens, 'version');
      const title = single(tokens, 'title');
      return {
        action,
        id: id.trim(),
        fromBlockId: fromBlockId.trim(),
        ...(familyId === undefined ? {} : { familyId }),
        ...(version === undefined ? {} : { version }),
        ...(title === undefined ? {} : { title }),
      };
    }
  }
}

/**
 * `--no-commit` / `--wait` 只对写入类命令合法（§3.1；ADR-0037 §3 把 §7 的 Git 记录表
 * 扩到 10 条新写入命令，所以这些命令也接受 `--no-commit`）；多传是 `usage`，不是被忽略。
 */
function isWriteCommand(
  command: CommandName,
  action: SessionAction | undefined,
  contentAction: string | undefined,
  protoAction: ProtoAction | undefined,
): boolean {
  if (command === 'init' || command === 'build' || command === 'publish') {
    return true;
  }
  if (command === 'session') {
    return action !== undefined && action !== 'status';
  }
  if (command === 'content') {
    return contentAction !== 'list' && contentAction !== 'show';
  }
  if (command === 'link') {
    return true;
  }
  if (command === 'proto') {
    return protoAction !== undefined && protoAction !== 'check';
  }
  return false;
}

function rejectReadOnlyGlobalFlags(
  tokens: RawTokens,
  command: CommandName,
  action: SessionAction | undefined,
  contentAction: string | undefined,
  protoAction: ProtoAction | undefined,
): CliFailure | null {
  if (isWriteCommand(command, action, contentAction, protoAction)) {
    return null;
  }
  const label =
    command +
    (action === undefined ? '' : ` ${action}`) +
    (contentAction === undefined ? '' : ` ${contentAction}`) +
    (protoAction === undefined ? '' : ` ${protoAction}`);
  if (tokens.flags.has('no-commit')) {
    return usageError({
      arg: '--no-commit',
      expected: '只在写入类命令上合法',
      received: `--no-commit（命令 ${label}）`,
    });
  }
  if (tokens.values.has('wait')) {
    return usageError({
      arg: '--wait',
      expected: '只在写命令上合法',
      received: `--wait（命令 ${label}）`,
    });
  }
  return null;
}

/**
 * 解析整条 argv。返回 `{ help }` / `{ version }` 时调用方应打纯文本并退出 0；
 * 返回 `Failure` 时调用方直接把它装进信封（退出码由表查出）。
 */
export function parseInvocation(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = {},
): ParseOutcome | CliFailure {
  // `--help` / `--version` 在**分词之前**就短路：裸调用（还没有命令名）也必须成功，
  // 而 `tokenize` 会把「没有命令」当 usage 错误。§3.1 说它们是唯二打纯文本的调用。
  if (argv.includes('--help')) {
    return { help: true, version: false };
  }
  if (argv.includes('--version')) {
    return { help: false, version: true };
  }

  const tokens = tokenize(argv);
  if (isFailure(tokens)) {
    return tokens;
  }

  // `--help` / `--version` 先短路：它们是唯二打纯文本的调用，不因别的参数非法而失败。
  if (tokens.flags.has('help')) {
    return { help: true, version: false };
  }
  if (tokens.flags.has('version')) {
    return { help: false, version: true };
  }

  const global = parseGlobal(tokens, cwd, env);
  if (isFailure(global)) {
    return global;
  }

  const command = tokens.command as CommandName;
  const action =
    command === 'session' ? (tokens.subcommand as SessionAction | undefined) : undefined;
  const protoAction =
    command === 'proto' ? (tokens.subcommand as ProtoAction | undefined) : undefined;
  const contentAction =
    command === 'content' && tokens.subcommand !== undefined
      ? contentActionPathOf(tokens.subcommand, tokens.sub2)
      : undefined;

  const rejected = rejectReadOnlyGlobalFlags(tokens, command, action, contentAction, protoAction);
  if (rejected !== null) {
    return rejected;
  }

  switch (command) {
    case 'init': {
      const init = parseInit(tokens);
      if (isFailure(init)) {
        return init;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, init, commandLabel: 'init' },
      };
    }
    case 'check':
    case 'verify': {
      const check = parseCheck(tokens, command);
      if (isFailure(check)) {
        return check;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, check, commandLabel: command },
      };
    }
    case 'build': {
      const build = parseBuild(tokens);
      if (isFailure(build)) {
        return build;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, build, commandLabel: 'build' },
      };
    }
    case 'publish': {
      const publish = parsePublish(tokens);
      if (isFailure(publish)) {
        return publish;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, publish, commandLabel: 'publish' },
      };
    }
    case 'session': {
      const session = parseSession(tokens);
      if (isFailure(session)) {
        return session;
      }
      return {
        help: false,
        version: false,
        invocation: {
          command,
          ...(session.action === undefined ? {} : { sessionAction: session.action }),
          global,
          session,
          commandLabel: `session ${session.action}`,
        },
      };
    }
    case 'content': {
      // tokenize 已保证 work/collection 落到第二级、list/show/hide/restore 停在第一级。
      const path = (contentAction ?? '') as ContentActionPath;
      const content = parseContentByPath(tokens, path);
      if (isFailure(content)) {
        return content;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, content, commandLabel: `content ${path}` },
      };
    }
    case 'link': {
      const link = parseLinkSet(tokens);
      if (isFailure(link)) {
        return link;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, link, commandLabel: 'link set' },
      };
    }
    case 'export': {
      const exp = parseExport(tokens);
      if (isFailure(exp)) {
        return exp;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, export: exp, commandLabel: 'export' },
      };
    }
    case 'deploy-check': {
      const deployCheck = parseDeployCheck(tokens);
      if (isFailure(deployCheck)) {
        return deployCheck;
      }
      return {
        help: false,
        version: false,
        invocation: { command, global, deployCheck, commandLabel: 'deploy-check' },
      };
    }
    case 'mcp': {
      return {
        help: false,
        version: false,
        invocation: {
          command,
          global,
          mcp: { followActive: tokens.flags.has('follow-active') },
          commandLabel: 'mcp',
        },
      };
    }
    case 'proto': {
      if (protoAction === undefined) {
        return usageError({
          arg: 'proto 的子命令',
          expected: 'init | check | promote | clone-block',
          received: '',
        });
      }
      const proto = parseProto(tokens, protoAction);
      if (isFailure(proto)) {
        return proto;
      }
      return {
        help: false,
        version: false,
        invocation: {
          command,
          global,
          proto,
          commandLabel: `proto ${protoAction}`,
        },
      };
    }
  }
}

/** 按动作路径判值（tokenize 已挡住路径残缺，这里只判选项值）。 */
function parseContentByPath(tokens: RawTokens, path: ContentActionPath): ContentArgs | CliFailure {
  switch (path) {
    case 'list': {
      const list = parseContentList(tokens);
      return isFailure(list) ? list : { action: path, list };
    }
    case 'show': {
      const show = parseContentShow(tokens);
      return isFailure(show) ? show : { action: path, show };
    }
    case 'work create': {
      const workCreate = parseWorkCreate(tokens);
      return isFailure(workCreate) ? workCreate : { action: path, workCreate };
    }
    case 'work delete': {
      const workDelete = parseEntityDelete(tokens, '作品');
      return isFailure(workDelete) ? workDelete : { action: path, workDelete };
    }
    case 'collection create': {
      const collectionCreate = parseCollectionCreate(tokens);
      return isFailure(collectionCreate) ? collectionCreate : { action: path, collectionCreate };
    }
    case 'collection delete': {
      const collectionDelete = parseEntityDelete(tokens, '合集');
      return isFailure(collectionDelete) ? collectionDelete : { action: path, collectionDelete };
    }
    case 'hide': {
      const hide = parseContentHide(tokens);
      return isFailure(hide) ? hide : { action: path, hide };
    }
    case 'restore': {
      const restore = parseContentHide(tokens);
      return isFailure(restore) ? restore : { action: path, restore };
    }
  }
}
