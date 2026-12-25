/**
 * `main`：argv → 命令 → 信封 → 退出码（`skill-commands.md` §3.2 / §3.3）。
 *
 * 这里是整个 CLI 唯一「决定进程退出码」的地方，但它**不调用** `process.exit`
 * （`packages.md` §5.12：`main` 返回数字，退出由入口决定）。这样测试可以直接拿返回值断言，
 * 也不会有「输出还没刷完就被 exit 掐掉」的老问题。
 *
 * 三层职责，顺序不能反：
 * 1. `parseInvocation` 只判参数合法性与形状，失败已经是 `usage` 载荷；
 * 2. 命令层只回 `CommandOutcome`，不碰 JSON、不碰退出码；
 * 3. 本文件把结果装进信封、序列化到 stdout、把人类文本留给 stderr。
 */

import { performance } from 'node:perf_hooks';

import { parseInvocation, type Invocation } from './args.js';
import { runBuild } from './commands/build.js';
import { runCheck } from './commands/check.js';
import { runContent } from './commands/content.js';
import { runDeployCheck } from './commands/deploy-check.js';
import { runExport } from './commands/export.js';
import { runInit } from './commands/init.js';
import { runLinkSet } from './commands/link.js';
import { runProto } from './commands/proto.js';
import { runPublish } from './commands/publish.js';
import { runSession } from './commands/session.js';
import { runMcpStdio } from './mcp/index.js';
import { internalError, usageError } from './errors.js';
import {
  EXIT_BY_ERROR_KIND,
  failure,
  serializeEnvelope,
  success,
  type EnvelopeMeta,
  type Failure,
} from './envelope.js';
import type { CommandContext, CommandOutcome, KernelDeps } from './types.js';

/**
 * `--help` 的纯文本（§3.1：`--help`/`--version` 是唯二打纯文本到 stdout 的调用）。
 *
 * §4.5 要求 `--help` 里写清 `pid` 在两种模式下的不同含义，所以这里单列一行，
 * 不把锁语义塞进参数列表。
 */
export const HELP_TEXT = [
  'psb —— 摄影建站工具的本地内核命令行',
  '',
  '用法：psb <命令> [选项]',
  '',
  '命令：',
  '  init                          初始化项目（写 project.json / 目录骨架 / git）',
  '  check [--level save|relation|source|publish]   只读检查（不写盘、不取锁、不提交）',
  '  build [--preview]             构建站点产物到 dist/',
  '  publish                       构建（强制重建）并发布到 dist/<locale>/',
  '  verify                        check --level publish 的别名',
  '  session begin|status|end|force-unlock   会话锁',
  '  content list|show             内容目录与单实体详情（只读；不含 assets，素材请查 content/assets.json 或 MCP）',
  '  content work create|delete    建作品骨架 / 移入回收区',
  '  content collection create|delete   建合集 / 移入回收区',
  '  content hide|restore          撤下 / 取回（work|collection|page）',
  '  link set --work|--collection|--nav|--page   挪成员 / 父子 / 导航槽 / 页面模块',
  '  export --out <file.zip>       打包既有 dist/（不联网）',
  '  deploy-check [--platform <p>] [--url <u>] [--base-path <bp>]   上线前本地包与上线后网址只读体检',
  '  proto init|check|promote|clone-block       同源原型沙盒与四步转正工厂',
  '  mcp                           启动内置 stdio JSON-RPC 2.0 MCP 服务',
  '',
  '全局选项：',
  '  --root <path>      项目根目录，默认当前目录',
  '  --session <id>     会话 id（26 位大写 ULID），默认读环境变量 PSB_SESSION_ID',
  '  --wait <秒>        等待锁的时长 0–300，默认 0（只对写命令有效）',
  '  --no-commit        不产生 git 提交（只对写入类命令有效）',
  '  --quiet            抑制 stderr 上的人类摘要，不影响 stdout 与退出码',
  '  --help / --version 打印本帮助或版本号后退出 0',
  '',
  '退出码：',
  '  0  成功',
  '  1  诊断报错（diagnostics）',
  '  2  用法错误、前置条件不满足或结构校验失败（usage / precondition / schema）',
  '  3  只读或锁冲突（readonly / locked）',
  '  4  环境或文件系统错误（env）',
  '  5  内部异常（internal）',
  '  6  版本不兼容（version）',
  '',
  '锁的 pid 语义（两种模式不同）：',
  '  mode=process  pid 是取锁的进程；进程正常退出会释放，异常残留需人确认后释放。',
  '  mode=session  pid 是申请会话的进程；只有 session end 或 force-unlock 会释放，',
  '                正常退出不释放；pid 不存活时 UI 才允许点亮「释放」按钮。',
  '',
  '会印在站上的字（标题、正文、介绍、alt、合集名、导航标签）只能改项目文件；',
  '这 13 条内容与结构命令一律不收自由文本参数（ADR-0037 §2.2 零文本铁律）。',
  '',
  'stdout 恒为一个 JSON 对象；人类文本只在 stderr。',
].join('\n');

function metaOf(command: string, version: string, durationMs: number): EnvelopeMeta {
  return { command, version, durationMs };
}

/** 参数解析失败时命令名可能还没出现；信封的 `command` 不能为空，尽量取第一个非选项词。 */
function guessCommand(argv: readonly string[]): string {
  for (const token of argv) {
    if (!token.startsWith('--')) {
      return token;
    }
  }
  return '';
}

function emit(
  deps: KernelDeps,
  envelope: ReturnType<typeof success> | ReturnType<typeof failure>,
): number {
  deps.stdout(serializeEnvelope(envelope));
  return envelope.exitCode;
}

async function dispatch(invocation: Invocation, ctx: CommandContext): Promise<CommandOutcome> {
  const { global } = invocation;
  switch (invocation.command) {
    case 'init': {
      if (invocation.init === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.init') };
      }
      return runInit(ctx, { global, init: invocation.init });
    }
    case 'check': {
      if (invocation.check === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.check') };
      }
      return runCheck(ctx, { global, check: invocation.check });
    }
    case 'verify': {
      if (invocation.check === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.verify') };
      }
      return runCheck(ctx, { global, check: invocation.check }, { asVerify: true });
    }
    case 'build': {
      if (invocation.build === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.build') };
      }
      return runBuild(ctx, { global, build: invocation.build });
    }
    case 'publish': {
      if (invocation.publish === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.publish') };
      }
      return runPublish(ctx, { global, publish: invocation.publish });
    }
    case 'session': {
      if (invocation.session === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.session') };
      }
      return runSession(ctx, { global, session: invocation.session });
    }
    case 'content': {
      if (invocation.content === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.content') };
      }
      return runContent(ctx, { global, content: invocation.content });
    }
    case 'link': {
      if (invocation.link === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.link') };
      }
      return runLinkSet(ctx, { global, link: invocation.link });
    }
    case 'export': {
      if (invocation.export === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.export') };
      }
      return runExport(ctx, { global, exportArgs: invocation.export });
    }
    case 'deploy-check': {
      if (invocation.deployCheck === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.deploy-check') };
      }
      return runDeployCheck(ctx, { global, deployCheck: invocation.deployCheck });
    }
    case 'mcp': {
      // `mcp` 走专用 stdio JSON-RPC 通道，已由 main() 前置分流，不进入信封出口。
      return { kind: 'internal', failure: internalError('dispatch.mcp') };
    }
    case 'proto': {
      if (invocation.proto === undefined) {
        return { kind: 'internal', failure: internalError('dispatch.proto') };
      }
      return runProto(ctx, { global, proto: invocation.proto });
    }
  }
}

/**
 * 跑一次 CLI。
 *
 * 返回退出码；stdout 已经按 §3.2 写好一个 JSON 对象（`--help`/`--version` 除外）。
 * 任何未预期异常都折成 `internal`（退出码 5），不把栈打到 stdout。
 */
export async function main(argv: string[], deps: KernelDeps): Promise<number> {
  const startedAt = performance.now();
  const elapsed = (): number => Math.round(performance.now() - startedAt);

  const parsed = parseInvocation(argv, deps.cwd, deps.env);
  if ('errorKind' in parsed) {
    const meta = metaOf(guessCommand(argv), deps.version, elapsed());
    return emit(deps, failure(meta, parsed));
  }

  if (parsed.help) {
    deps.stdout(`${HELP_TEXT}\n`);
    return 0;
  }
  if (parsed.version) {
    deps.stdout(`${deps.version}\n`);
    return 0;
  }

  const invocation = parsed.invocation;
  if (invocation === undefined) {
    const meta = metaOf(guessCommand(argv), deps.version, elapsed());
    return emit(
      deps,
      failure(
        meta,
        usageError({
          arg: 'command',
          expected:
            'init | check | build | publish | verify | session | content | link | export | deploy-check | mcp | proto',
          received: '',
        }),
      ),
    );
  }

  if (invocation.command === 'mcp') {
    try {
      return await runMcpStdio({
        root: invocation.global.root,
        quiet: invocation.global.quiet,
        followActive: invocation.mcp?.followActive ?? false,
        deps,
      });
    } catch (error) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      deps.stderr(`psb: mcp 服务异常退出：${detail}\n`);
      return 5;
    }
  }

  const ctx: CommandContext = { cwd: deps.cwd, deps, json: true };
  const meta = metaOf(invocation.commandLabel, deps.version, 0);

  let outcome: CommandOutcome;
  try {
    outcome = await dispatch(invocation, ctx);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    deps.stderr(`psb: 未捕获异常（${invocation.commandLabel}）：${detail}\n`);
    outcome = { kind: 'internal', failure: internalError(`uncaught.${invocation.commandLabel}`) };
  }

  const finalMeta = { ...meta, durationMs: elapsed() };

  if (outcome.failure !== undefined) {
    return emit(deps, failure(finalMeta, outcome.failure));
  }

  // 命令层回「成功」但忘了给 value 也是 bug：信封的 `value` 不能是 undefined。
  if (outcome.kind !== 'none') {
    const failureValue: Failure = internalError(`outcome.${outcome.kind}`);
    return emit(deps, failure(finalMeta, failureValue));
  }

  return emit(deps, success(finalMeta, outcome.value ?? {}));
}

/** 退出码表本身也要能从外部查（脚本与测试共用一份）。 */
export { EXIT_BY_ERROR_KIND };
