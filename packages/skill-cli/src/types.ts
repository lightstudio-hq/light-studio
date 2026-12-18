/**
 * 公共形状（docs/architecture/packages.md §5.12）。
 *
 * `KernelDeps` 是 §5.12 提到、但仓库里**没有定义**的那个类型（`createProgram(deps:
 * KernelDeps)` / `main(argv, deps)` 用了它，却没有任何包或文档给出字段）。本实现把它
 * 收窄到「命令层真正需要的外部事实」：版本号、内置模板根、时钟、id 生成、环境变量、
 * stdout/stderr 出口。测试因此可以在不碰真实用户目录的前提下驱动全部命令。
 *
 * 与 §5.12 的两处偏差已在手记里列为待拍板项：
 * - `CommandSpec.args` 在契约里是 `z.ZodTypeAny`，本实现是自有的参数描述（零第三方依赖，
 *   见 `args.ts` 文件头）；
 * - `CommandSpec.run` 在契约里回 `ErrorKind | 'none'`，回不出载荷（诊断数组、锁快照），
 *   本实现回 `CommandOutcome`。
 */

import type { ErrorKind, Failure } from './envelope.js';
import type { VisualCaptureProvider } from './visual-audit/types.js';

/** 命令层需要的外部事实；生产入口用 `systemDeps()`，测试用自造的对象。 */
export interface KernelDeps {
  /** `psb` 自身版本，进信封的 `cli.version`（§3.2）。 */
  readonly version: string;
  /** 进锁记录的 `appVersion`（`project-layout.md` §7 G2-11）。 */
  readonly appVersion: string;
  /** 可选内置模板根（`PSB_BUILTIN_TEMPLATES` 或测试注入）；用户模板在项目里覆盖它。 */
  readonly builtinTemplatesDir?: string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
  readonly previewBasePath?: string;
  /** 可选视觉拍图提供者（桌面走 Electron 离屏截图，CLI/服务器走本地无头浏览器）。 */
  readonly visualCaptureProvider?: VisualCaptureProvider;
  readonly now: () => Date;
  /** ULID 生成器（buildId / sessionId）；注入是为了测试可复现。 */
  readonly newId: () => string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** 可选注入流：供 `psb mcp` 在单测中驱动标准输入/输出，缺省读 `process.stdin` / 写 `stdout`。 */
  readonly stdin?: NodeJS.ReadableStream;
  readonly stdoutStream?: NodeJS.WritableStream;
}

export interface CommandContext {
  readonly cwd: string;
  readonly deps: KernelDeps;
  /**
   * 契约里有这个字段，但 `--json` 不在 §3.1 的参数面里，而且 stdout 永远是 JSON
   * （§3.2 第 1 条）。因此恒为 `true`：保留字段以免调用方拿不到，也不引入一个假开关。
   */
  readonly json: boolean;
}

/** 一条命令的结果：`'none'` = 成功（退出码 0），其余按 `EXIT_BY_ERROR_KIND` 查表。 */
export interface CommandOutcome {
  readonly kind: ErrorKind | 'none';
  readonly value?: unknown;
  readonly failure?: Failure;
}

export const OK: CommandOutcome = { kind: 'none' };

export function failed(failure: Failure): CommandOutcome {
  return { failure, kind: failure.errorKind };
}

export function succeeded(value: unknown): CommandOutcome {
  return { kind: 'none', value };
}
