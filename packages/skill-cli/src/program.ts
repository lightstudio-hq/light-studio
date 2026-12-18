/**
 * 命令注册表（`packages.md` §5.12 的 `createProgram`）。
 *
 * 契约里 `createProgram(deps: KernelDeps): Command` 返回的是 `commander` 的 `Command`，
 * 而 `commander` 不在 `toolchain.md` §4.2 的运行时依赖白名单里（两份冻结文档冲突，
 * 见手记 E-04）。所以本实现的 `Program` 是自有形状：`commands` 是只读注册表，
 * `run(argv)` 直接转给 `main`。对调用方而言用法一样（`await createProgram(deps).run(argv)`），
 * 只是拿不到 commander 的链式 API——CLI 侧也确实不需要。
 *
 * 参数面**不在这里重述**：`args.ts` 的 `GLOBAL_OPTIONS` / `COMMAND_OPTIONS` 是唯一来源，
 * 本文件只是把它按命令投影成注册表条目。加选项只改 `args.ts` 一处。
 */

import {
  COMMAND_NAMES,
  COMMAND_OPTIONS,
  CONTENT_OPTIONS,
  GLOBAL_OPTIONS,
  PROTO_ACTIONS,
  PROTO_OPTIONS,
  SESSION_ACTIONS,
  SESSION_OPTIONS,
  type CommandName,
  type ContentActionPath,
  type OptionSpec,
  type ProtoAction,
  type SessionAction,
} from './args.js';
import { main } from './main.js';
import type { KernelDeps } from './types.js';

/** 一条命令的公开描述：名字、一句话摘要、参数面、是否写盘、是否取锁（§2.1 的表）。 */
export interface CommandSpec {
  readonly name:
    CommandName | `${CommandName} ${SessionAction}` | `content ${string}` | `proto ${ProtoAction}`;
  readonly summary: string;
  /** 本命令自己的选项（不含全局选项）。 */
  readonly options: readonly OptionSpec[];
  /** 是否写盘（`check` / `verify` / `session status` / 读命令与 `export` 为 false）。 */
  readonly writes: boolean;
  /** 是否需要在写之前取 `.lock`。 */
  readonly takesLock: boolean;
  /** 是否已实现；未实现的必须回 `precondition: 'not-implemented'`（§2.1 注 2）。 */
  readonly implemented: boolean;
}

const COMMAND_SUMMARY: Readonly<Record<CommandName, string>> = {
  init: '初始化项目并做首次提交',
  check: '只读检查，不写盘不提交',
  build: '构建站点产物到 dist/',
  publish: '构建（强制重建）并发布到正式目录',
  verify: 'check --level publish 的纯别名',
  session: '会话锁：begin / status / end / force-unlock',
  content: '内容目录与结构：list / show / work|collection create|delete / hide / restore',
  link: '结构关系：link set --work | --collection | --nav | --page',
  export: '打包既有 dist/ 为 zip（不联网、不产生「已上线」）',
  'deploy-check': '上线前本地包与上线后公网网址只读体检（不写盘、不取锁）',
  mcp: '启动标准输入/输出 JSON-RPC 2.0 MCP 服务（供外部 AI 客户端连接）',
  proto: '同源原型沙盒与四步转正工厂：init / check / promote / clone-block',
};

const PROTO_SUMMARY: Readonly<Record<ProtoAction, string>> = {
  init: '在 .studio/ai-prototypes/<id>/ 创建原型工作区骨架',
  check: '四维静态与可选视觉审计（支持 --auto-fix 确定性修复）',
  promote: '四步转正工厂：审计 -> block.json -> 双底色缩略图 -> 暂存或落盘提交',
  'clone-block': '从官方或项目已有板块复制一份到原型沙盒用于二次定制',
};

const SESSION_SUMMARY: Readonly<Record<SessionAction, string>> = {
  begin: '申请会话锁（非幂等）',
  status: '只读查看锁与写权限',
  end: '结束本会话并释放锁',
  'force-unlock': '人工确认后强制释放任意锁（不回滚、不留副本）',
};

/** ADR-0037 §2.3 的 13 条内容与结构命令（规范动作路径 → 摘要）。 */
const CONTENT_SUMMARY: Readonly<Record<ContentActionPath, string>> = {
  list: '目录卡：id、名称、所属、状态、路径；坏文件列末尾并计数',
  show: '单实体完整 JSON + 源文件路径 + 引用它的页面',
  'work create': '由素材 id 建作品骨架（1 个 = single、多个 = series）',
  'work delete': '移入 .trash/（ADR-0038），返回牵连清单',
  'collection create': '建合集骨架，缺省名「未命名合集」',
  'collection delete': '移入 .trash/，返回牵连清单；不级联',
  hide: '撤下：站点不出现，文件与地址保留（页面走 withdrawn）',
  restore: '取回撤下的内容',
};

/**
 * 读命令与写命令的划分（skill-commands.md §2.1 的「写盘 / 取锁」列 + ADR-0037 §2.1.4：
 * 所有写入类新命令取锁；读命令与 export 不取锁）。
 */
const CONTENT_READ_ACTIONS: ReadonlySet<ContentActionPath> = new Set<ContentActionPath>([
  'list',
  'show',
]);

/** 阶段 1 未实现的命令；本集合为空，留给未来未实现的命令（§2.1 注 2 的纪律常驻）。 */
const NOT_IMPLEMENTED: ReadonlySet<string> = new Set<string>([]);

function specFor(name: CommandName): readonly CommandSpec[] {
  if (name === 'session') {
    return SESSION_ACTIONS.map((action) => ({
      name: `session ${action}` as const,
      summary: SESSION_SUMMARY[action],
      options: SESSION_OPTIONS[action],
      writes: action !== 'status',
      takesLock: action !== 'status',
      implemented: true,
    }));
  }
  if (name === 'content') {
    return (Object.keys(CONTENT_SUMMARY) as ContentActionPath[]).map((action) => ({
      name: `content ${action}`,
      summary: CONTENT_SUMMARY[action],
      options: CONTENT_OPTIONS[action],
      writes: !CONTENT_READ_ACTIONS.has(action),
      takesLock: !CONTENT_READ_ACTIONS.has(action),
      implemented: !NOT_IMPLEMENTED.has(`content ${action}`),
    }));
  }
  if (name === 'proto') {
    return PROTO_ACTIONS.map((action) => ({
      name: `proto ${action}` as const,
      summary: PROTO_SUMMARY[action],
      options: PROTO_OPTIONS[action],
      writes: action !== 'check',
      takesLock: action === 'promote',
      implemented: !NOT_IMPLEMENTED.has(`proto ${action}`),
    }));
  }
  return [
    {
      name,
      summary: COMMAND_SUMMARY[name],
      options: COMMAND_OPTIONS[name],
      writes: name === 'init' || name === 'build' || name === 'publish' || name === 'link',
      // `check` / `verify` / 读命令 / `export` 永不取锁（§5.2 / §4.2 / ADR-0037 §2.1.4）。
      takesLock: name === 'init' || name === 'build' || name === 'publish' || name === 'link',
      implemented: !NOT_IMPLEMENTED.has(name),
    },
  ];
}

/** 全部命令条目（顺序与 `args.ts` 的 `COMMAND_NAMES` 一致）。 */
export const COMMAND_SPECS: readonly CommandSpec[] = COMMAND_NAMES.flatMap((name) => [
  ...specFor(name),
]);

export interface Program {
  readonly commands: readonly CommandSpec[];
  /** 全局选项表（所有命令共用，§3.1）。 */
  readonly globalOptions: readonly OptionSpec[];
  run(argv: readonly string[]): Promise<number>;
}

/** 造一个 `Program`；`deps` 由入口（`cli.ts`）或测试提供。 */
export function createProgram(deps: KernelDeps): Program {
  return {
    commands: COMMAND_SPECS,
    globalOptions: GLOBAL_OPTIONS,
    run: (argv) => main([...argv], deps),
  };
}
