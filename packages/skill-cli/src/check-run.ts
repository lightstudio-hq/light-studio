/**
 * 规则执行与结论装配（`checks.md` §3 / §5 / §7，`skill-commands.md` §3.3）。
 *
 * 分工按 `packages.md` 走：**判决**在 `packages/checks` 的 12 个纯函数里，**结论形状与
 * 阻塞语义**在 `packages/validation`，本文件只做「调谁、按什么顺序、退出码由什么决定」。
 *
 * 分工（ADR-0019 / D-088、D-090）：**结论装配在装配层（本包）**，因为 `inputs` / `inputDigest`
 * 要的「本次实际读到的文件集」只有读盘层知道；`validation` 保持纯装配件，不拥有读盘。
 * 规则所属的检查时机取自 `@psb/checks` 的 `RuleDescriptor.level`（D-089），本包不再另存一张表。
 */

import {
  RULES,
  checkBlockContent,
  emit,
  runRule,
  type CheckInput,
  type RuleDescriptor,
} from '@psb/checks';
import type { Diagnostic, DiagnosticCategory } from '@psb/core-schema';
import { scopeDigest, type Sha256Hex } from '@psb/project-io';
import { aggregateDiagnostics } from '@psb/validation';

import type { EnvelopeConclusionSummary } from './envelope.js';

/** 四级检查时机；`verify` 只用 `publish`。与 `DiagnosticCategory` 同一组值（D-089）。 */
export type CheckLevel = DiagnosticCategory;

/** 一条结论（`checks.md` §5 的字段表，一字不改）。 */
export interface Conclusion {
  readonly checkId: string;
  readonly ruleId: string;
  readonly level: CheckLevel;
  readonly verdict: 'pass' | 'fail' | 'stale' | 'unknown';
  readonly diagnostics: readonly Diagnostic[];
  readonly inputs: readonly string[];
  readonly inputDigest: string;
  readonly externalInputs: readonly string[];
  readonly checkedAt: string;
}

export interface CheckRunOptions {
  /** 要跑的级别；空数组 = 全部。 */
  readonly levels: readonly CheckLevel[];
  /** `--only`：命中即只跑这些规则（§5.2：与 `--level` 同时给时 `--only` 赢）。 */
  readonly only?: readonly string[];
  /** 结论绑定的源文件（`path` 相对项目根），用于 `inputs` / `inputDigest`。 */
  readonly inputs: readonly { readonly path: string; readonly sha256: string }[];
  /** 外部输入（git 状态等），进 `externalInputs`。 */
  readonly externalInputs?: readonly string[];
  readonly checkedAt: string;
  readonly sha256Hex: Sha256Hex;
  /**
   * 读盘层补进来的事实：一处产物都没有（§5.2 末条）。
   *
   * `checks.md` §8 第 6 条禁止规则自己读盘，所以 CHK-12 只能判别人给的
   * `ArtifactSnapshot`；没有快照时它返回空数组——那会让「dist 不存在」变成通过，
   * 与 §5.2「verdict stale + `build.stale` + 退出 1」直接冲突。这条事实由读盘层补，
   * 本层只把它派给 CHK-12（手记 E-04）。
   */
  readonly artifactMissing?: boolean;
}

export interface CheckRun {
  readonly conclusions: readonly Conclusion[];
  readonly diagnostics: readonly Diagnostic[];
  /** 任一 fail、或发布级 stale ⇒ 1；其余 0（§3.3）。 */
  readonly exitCode: 0 | 1;
}

function selectRules(options: CheckRunOptions): readonly RuleDescriptor[] {
  if (options.only !== undefined && options.only.length > 0) {
    const wanted = new Set(options.only);
    return RULES.filter((rule) => wanted.has(rule.id));
  }
  const wanted = new Set(options.levels);
  return RULES.filter((rule) => wanted.has(rule.level));
}

/**
 * 判定一条结论的 `verdict`。
 *
 * - 任一 `error` ⇒ `fail`；
 * - 发布级的 `build.stale` ⇒ `stale`（§5.2：dist 缺失不是错误，是「过期」，且仍退出 1）；
 * - 剩下全 `pass`。
 *
 * 注意 `warning` 不改 verdict（§3.3：warn/info 永不影响退出码）。
 */
function verdictOf(
  rule: RuleDescriptor,
  diagnostics: readonly Diagnostic[],
): Conclusion['verdict'] {
  const hasError = diagnostics.some((item) => item.severity === 'error');
  if (hasError) {
    return 'fail';
  }
  if (rule.level === 'publish' && diagnostics.some((item) => item.code === 'build.stale')) {
    return 'stale';
  }
  return 'pass';
}

/** 跑一组规则，产出一组结论（顺序 = `RULES` 顺序 = `checks.md` §7 的执行顺序）。 */
export function runChecks(input: CheckInput, options: CheckRunOptions): CheckRun {
  const rules = selectRules(options);
  const inputs = options.inputs
    .map((entry) => entry.path)
    .slice()
    .sort();
  const inputDigest = scopeDigest(
    options.inputs.map((entry) => ({ path: entry.path, sha256: entry.sha256 })),
    options.sha256Hex,
  );
  const externalInputs = [...(options.externalInputs ?? [])].sort();

  const conclusions: Conclusion[] = [];
  const allDiagnostics: Diagnostic[] = [];

  for (const rule of rules) {
    const execution =
      rule.id === 'CHK-10' && input.blockPages !== undefined
        ? {
            diagnostics: [
              ...checkBlockContent(input.blockPages, 'save', input.blockDiagnostics),
              ...checkBlockContent(input.blockPages, 'source', input.blockDiagnostics),
            ],
          }
        : rule.id === 'CHK-12' && options.artifactMissing === true
          ? { diagnostics: missingArtifact() }
          : runRule(rule, input, { stage: rule.level });
    const verdict = verdictOf(rule, execution.diagnostics);
    conclusions.push({
      checkId: `${rule.id}:${options.checkedAt}`,
      ruleId: rule.id,
      level: rule.level,
      verdict,
      diagnostics: execution.diagnostics,
      inputs,
      inputDigest,
      externalInputs,
      checkedAt: options.checkedAt,
    });
    allDiagnostics.push(...execution.diagnostics);
  }

  if (input.blockPages !== undefined && (options.only === undefined || options.only.length === 0)) {
    for (const level of options.levels) {
      const diagnostics = checkBlockContent(input.blockPages, level, input.blockDiagnostics);
      conclusions.push({
        checkId: `W16-BLOCK-${level}:${options.checkedAt}`,
        ruleId: `W16-BLOCK-${level}`,
        level,
        verdict: diagnostics.some((item) => item.severity === 'error') ? 'fail' : 'pass',
        diagnostics,
        inputs,
        inputDigest,
        externalInputs,
        checkedAt: options.checkedAt,
      });
      allDiagnostics.push(...diagnostics);
    }
  }
  const diagnostics = aggregateDiagnostics(allDiagnostics);
  const exitCode: 0 | 1 = conclusions.some(
    (item) => item.verdict === 'fail' || (item.level === 'publish' && item.verdict === 'stale'),
  )
    ? 1
    : 0;

  return { conclusions, diagnostics, exitCode };
}

/** §5.2 末条：没有任何产物 → CHK-12 的结论是 `stale`，码 `build.stale`（warning 级）。 */
function missingArtifact(): readonly Diagnostic[] {
  return [
    emit('build.stale', { scopes: 'all', manifestPath: 'dist' }, { kind: 'artifact', id: 'dist' }),
  ];
}

/** 结论 → 信封摘要（`envelope.ts` 只认这四个字段）。 */
export function summarize(
  conclusions: readonly Conclusion[],
): readonly EnvelopeConclusionSummary[] {
  return conclusions.map((item) => ({
    ruleId: item.ruleId,
    level: item.level,
    verdict: item.verdict,
    diagnostics: item.diagnostics,
  }));
}

/** `usage` 之外，`--level` 的取值域也只看这张表。 */
export const CHECK_LEVELS: readonly CheckLevel[] = ['save', 'relation', 'source', 'publish'];

/** 给命令层用：结论里所有 `error` 诊断（阻塞项，§3.3 顶层 `diagnostics[]` 只放这些）。 */
export function blockingDiagnostics(run: CheckRun): readonly Diagnostic[] {
  if (run.exitCode === 0) {
    return [];
  }
  // 发布级 `stale` 也是失败（退出码 1），它的 `build.stale` 是 warning 级，
  // 所以不能只挑 severity === 'error'——否则顶层 diagnostics[] 会空着，
  // 调用方看不到「为什么失败」。
  const stale = run.conclusions.some(
    (item) => item.level === 'publish' && item.verdict === 'stale',
  );
  return run.diagnostics.filter(
    (item) => item.severity === 'error' || (stale && item.code === 'build.stale'),
  );
}

/** 兜底：规则抛出的 `check.rule_crashed` 属于程序 bug（退出码 5），由命令层转 `internal`。 */
export function hasRuleCrashed(run: CheckRun): boolean {
  return run.diagnostics.some((item) => item.code === 'check.rule_crashed');
}
