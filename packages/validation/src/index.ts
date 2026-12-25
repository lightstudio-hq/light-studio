/**
 * `@psb/validation` — 诊断装配层。
 *
 * 职责边界（docs/architecture/packages.md §5.7、docs/specs/diagnostics.md）：
 * - 只做结构：把 `checks` 的 `Diagnostic[]` 与 schema 校验错误合流成一张列表，
 *   补 severity、按 code 查表、去重、分级阻塞；**不拼任何用户可见文案**（文案在 `i18n`）。
 * - 不决定退出码（`skill-cli` 的事），不做规则判定（`checks` 的事）。
 *
 * 横切形状（`Diagnostic` / `DiagnosticTarget` / `Severity` / `TargetKind` / 参数值）按 D-052
 * 只有一个源：`@psb/core-schema`。本文件只保留装配层自己的 `stage` / `segment` 目录
 * （`VALIDATION_CODES`）；它的 61 条 code 与 core-schema 的 `DIAGNOSTIC_CODES` 由
 * `tests/unit/validation/` 下的跨包对拍测试保证一致。
 */

import type {
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticParamValue,
  DiagnosticTarget,
  DiagnosticTargetKind,
  Severity,
} from '@psb/core-schema';

export type { Diagnostic, DiagnosticTarget } from '@psb/core-schema';

/** 诊断严重级（diagnostics.md §3）：error 拦所属门，warning/info 不拦。唯一实现见 core-schema。 */
export type DiagnosticSeverity = Severity;

/** 检查时机（checks.md §7）：保存 / 关系 / 源码 / 发布。 */
export type DiagnosticStage = DiagnosticCategory;

/** code 的段名（diagnostics.md §2）。 */
export type DiagnosticSegment =
  | 'address'
  | 'media'
  | 'work'
  | 'collection'
  | 'page'
  | 'project'
  | 'build'
  | 'git'
  | 'check'
  | 'template'
  | 'block'
  | 'migration';

/** target.kind 的封闭集（diagnostics.md §4）；唯一实现见 core-schema。 */
export type TargetKind = DiagnosticTargetKind;

/** params 的值类型（diagnostics.md §4.2、ADR-0001）；唯一实现见 core-schema。 */
export type ParamValue = DiagnosticParamValue;

export type DiagnosticParams = Readonly<Record<string, ParamValue>>;

/**
 * 外部传入的诊断（例如 `checks` 的返回值或反序列化的缓存结论）。
 * `params` 放宽成 unknown，由 `adoptDiagnostic` 按 code 表校验后再收窄。
 */
export interface DiagnosticLike {
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly target: DiagnosticTarget;
  readonly evidence?: Diagnostic['evidence'];
}

/** 一条 code 的结构化契约。 */
export interface DiagnosticSpec {
  readonly code: DiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly stage: DiagnosticStage;
  readonly segment: DiagnosticSegment;
  readonly params: readonly string[];
  readonly targets: readonly TargetKind[];
}

/**
 * schema / 解析层错误（zod 或 JSON 解析）。它们没有 code 表条目，
 * 走 `Result.ok=false` 通道（diagnostics.md §11.5），但需要和规则诊断出现在同一张列表里。
 */
export interface SchemaIssue {
  readonly code: 'schema.invalid';
  readonly path: string;
  readonly expected?: string;
  readonly received?: string;
}

/** 最小可用的 zod issue 形状（避免在这里依赖 zod）。 */
export interface ZodIssueLike {
  readonly code: string;
  readonly path: readonly (string | number)[];
  readonly expected?: string;
  readonly received?: string;
}

/** 现行 code 表的装配目录。severity/stage/params/targets 以 docs/specs/diagnostics.md §6 为准。 */
export const VALIDATION_CODES: readonly DiagnosticSpec[] = [
  // §6.1 address（5）
  {
    code: 'address.invalid_chars',
    severity: 'error',
    stage: 'save',
    segment: 'address',
    params: ['locale', 'entityId', 'slug', 'char'],
    targets: ['address'],
  },
  {
    code: 'address.too_long',
    severity: 'error',
    stage: 'save',
    segment: 'address',
    params: ['slug', 'length', 'max'],
    targets: ['address'],
  },
  {
    code: 'address.duplicate',
    severity: 'error',
    stage: 'save',
    segment: 'address',
    params: ['locale', 'slug', 'count', 'ids'],
    targets: ['address'],
  },
  {
    code: 'address.reserved_word',
    severity: 'error',
    stage: 'save',
    segment: 'address',
    params: ['slug', 'reserved'],
    targets: ['address'],
  },
  {
    code: 'address.parent_prefix_mismatch',
    severity: 'error',
    stage: 'save',
    segment: 'address',
    params: ['locale', 'pageId', 'slug', 'parentSlug'],
    targets: ['page'],
  },
  // §6.2 media（4）
  {
    code: 'media.missing_original',
    severity: 'error',
    stage: 'relation',
    segment: 'media',
    params: ['assetId', 'path', 'reason'],
    targets: ['asset'],
  },
  {
    code: 'media.sha256_mismatch',
    severity: 'error',
    stage: 'relation',
    segment: 'media',
    params: ['assetId', 'expected', 'actual'],
    targets: ['asset'],
  },
  {
    code: 'media.duplicate_suspected',
    severity: 'info',
    stage: 'save',
    segment: 'media',
    params: ['assetId', 'candidateId', 'width', 'height'],
    targets: ['asset'],
  },
  {
    code: 'media.delete_blocked_by_reference',
    severity: 'error',
    stage: 'relation',
    segment: 'media',
    params: ['assetId', 'count', 'ids'],
    targets: ['asset'],
  },
  // §6.3 work（5）
  {
    code: 'work.title_too_long',
    severity: 'error',
    stage: 'save',
    segment: 'work',
    params: ['entityKind', 'entityId', 'length', 'max'],
    targets: ['work', 'asset', 'collection', 'page'],
  },
  {
    code: 'work.single_asset_conflict',
    severity: 'error',
    stage: 'save',
    segment: 'work',
    params: ['assetId', 'count', 'workIds'],
    targets: ['asset'],
  },
  {
    code: 'work.series_single_member',
    severity: 'warning',
    stage: 'relation',
    segment: 'work',
    params: ['workId', 'memberCount'],
    targets: ['work'],
  },
  {
    code: 'work.cover_not_in_members',
    severity: 'error',
    stage: 'save',
    segment: 'work',
    params: ['workId', 'coverAssetId'],
    targets: ['work'],
  },
  {
    code: 'work.missing_asset',
    severity: 'error',
    stage: 'relation',
    segment: 'work',
    params: ['workId', 'assetId', 'field'],
    targets: ['work'],
  },
  {
    code: 'work.missing',
    severity: 'error',
    stage: 'relation',
    segment: 'work',
    params: ['workId', 'field'],
    targets: ['work'],
  },
  // §6.4 collection（3）
  {
    code: 'collection.delete_blocked_by_page',
    severity: 'error',
    stage: 'relation',
    segment: 'collection',
    params: ['collectionId', 'count', 'ids'],
    targets: ['collection'],
  },
  {
    code: 'collection.has_children',
    severity: 'error',
    stage: 'relation',
    segment: 'collection',
    params: ['collectionId', 'count', 'ids'],
    targets: ['collection'],
  },
  {
    code: 'collection.cycle',
    severity: 'error',
    stage: 'relation',
    segment: 'collection',
    params: ['collectionId', 'count', 'ids'],
    targets: ['collection'],
  },
  // §6.5 page（5）
  {
    code: 'page.detail_preset_multiple',
    severity: 'error',
    stage: 'save',
    segment: 'page',
    params: ['count', 'ids'],
    targets: ['page'],
  },
  {
    code: 'page.module_follow_missing',
    severity: 'error',
    stage: 'relation',
    segment: 'page',
    params: ['pageId', 'moduleIndex', 'collectionId'],
    targets: ['module'],
  },
  {
    code: 'page.catalog_target_missing',
    severity: 'warning',
    stage: 'publish',
    segment: 'page',
    params: ['pageId', 'moduleIndex', 'entryIndex', 'entryTitle'],
    targets: ['module'],
  },
  {
    code: 'page.nav_missing_page',
    severity: 'error',
    stage: 'save',
    segment: 'page',
    params: ['navIndex', 'pageId'],
    targets: ['project'],
  },
  {
    code: 'page.nav_missing_translation',
    severity: 'warning',
    stage: 'relation',
    segment: 'page',
    params: ['navIndex', 'locale', 'pageId'],
    targets: ['project'],
  },
  // §6.6 project（3）
  {
    code: 'project.schema_too_new',
    severity: 'error',
    stage: 'save',
    segment: 'project',
    params: ['found', 'supported'],
    targets: ['project'],
  },
  {
    code: 'project.locale_not_declared',
    severity: 'warning',
    stage: 'save',
    segment: 'project',
    params: ['locale', 'declared', 'path'],
    targets: ['project'],
  },
  {
    code: 'project.preset_missing',
    severity: 'error',
    stage: 'source',
    segment: 'project',
    params: ['preset', 'path'],
    targets: ['project'],
  },
  // §6.7 build（4）
  {
    code: 'build.stale',
    severity: 'warning',
    stage: 'publish',
    segment: 'build',
    params: ['scopes', 'manifestPath'],
    targets: ['artifact'],
  },
  {
    code: 'build.asset_hash_mismatch',
    severity: 'error',
    stage: 'publish',
    segment: 'build',
    params: ['path', 'expected', 'actual'],
    targets: ['artifact'],
  },
  {
    code: 'build.link_policy_mixed',
    severity: 'error',
    stage: 'publish',
    segment: 'build',
    params: ['path', 'count', 'kind'],
    targets: ['artifact'],
  },
  {
    code: 'build.withdrawn_in_sitemap',
    severity: 'error',
    stage: 'publish',
    segment: 'build',
    params: ['pageId', 'slug', 'reason'],
    targets: ['artifact'],
  },
  // §6.8 git（1）
  {
    code: 'git.lock_conflict',
    severity: 'error',
    stage: 'save',
    segment: 'git',
    params: ['lockPath', 'pid', 'holder'],
    targets: ['repo'],
  },
  // §6.9 check（2）
  {
    code: 'check.result_stale',
    severity: 'warning',
    stage: 'relation',
    segment: 'check',
    params: ['checkId', 'ruleId', 'scopes'],
    targets: ['check'],
  },
  {
    code: 'check.rule_crashed',
    severity: 'error',
    stage: 'relation',
    segment: 'check',
    params: ['ruleId', 'stage', 'errorKind'],
    targets: ['check'],
  },
  // §6.10 template（17）
  {
    code: 'template.missing_manifest',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'path'],
    targets: ['artifact'],
  },
  {
    code: 'template.invalid_json',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['path', 'line', 'reason'],
    targets: ['artifact'],
  },
  {
    code: 'template.duplicate_id',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'directoryName'],
    targets: ['artifact'],
  },
  {
    code: 'template.contract_mismatch',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'found', 'supported'],
    targets: ['artifact'],
  },
  {
    code: 'template.slot_unknown',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'slot', 'location'],
    targets: ['artifact'],
  },
  {
    code: 'template.slot_duplicate',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'slot', 'location'],
    targets: ['artifact'],
  },
  {
    // 静态模板校验用 artifact，换版式时按页面模块用 page（diagnostics.md §6.10 的 target 列）。
    code: 'template.module_not_accepted',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'slot', 'moduleType', 'pageId'],
    targets: ['page', 'artifact'],
  },
  {
    code: 'template.missing_layout',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'pageKind'],
    targets: ['artifact', 'page'],
  },
  {
    code: 'template.token_unknown',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'token'],
    targets: ['artifact'],
  },
  {
    code: 'template.style_missing',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'path'],
    targets: ['artifact'],
  },
  {
    code: 'template.important_override',
    severity: 'warning',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'selector', 'property'],
    targets: ['artifact'],
  },
  {
    code: 'template.style_budget',
    severity: 'warning',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'bytes', 'budget'],
    targets: ['artifact'],
  },
  {
    code: 'template.color_literal',
    severity: 'warning',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'path', 'line', 'literal'],
    targets: ['artifact'],
  },
  {
    code: 'template.breakpoint_unknown',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'path', 'breakpoint'],
    targets: ['artifact'],
  },
  {
    code: 'template.renderer_timeout',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'ms', 'scope'],
    targets: ['artifact'],
  },
  {
    code: 'template.renderer_escape',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'capability'],
    targets: ['artifact'],
  },
  {
    code: 'template.renderer_invalid',
    severity: 'error',
    stage: 'source',
    segment: 'template',
    params: ['templateId', 'reason'],
    targets: ['artifact'],
  },
  // §6.11 板块（ADR-0062 / D-207）：资源契约 v3 的 source 级诊断，由 templates 加载器发出。
  {
    code: 'block.invalid_manifest',
    severity: 'error',
    stage: 'source',
    segment: 'block',
    params: ['blockId', 'field', 'reason'],
    targets: ['artifact'],
  },
  {
    code: 'block.resource_invalid',
    severity: 'error',
    stage: 'source',
    segment: 'block',
    params: ['blockId', 'resource', 'reason'],
    targets: ['artifact'],
  },
  {
    code: 'block.version_unsupported',
    severity: 'error',
    stage: 'source',
    segment: 'block',
    params: ['blockId', 'found', 'supported'],
    targets: ['artifact'],
  },
  {
    code: 'block.adaptation_unsupported',
    severity: 'error',
    stage: 'source',
    segment: 'block',
    params: ['blockId', 'resource', 'reason'],
    targets: ['artifact'],
  },
  {
    code: 'block.incompatible',
    severity: 'error',
    stage: 'save',
    segment: 'block',
    params: ['blockId', 'reason'],
    targets: ['page'],
  },
  {
    code: 'block.params_invalid',
    severity: 'error',
    stage: 'save',
    segment: 'block',
    params: ['blockId', 'field', 'reason'],
    targets: ['page'],
  },
  {
    code: 'block.binding_missing',
    severity: 'error',
    stage: 'relation',
    segment: 'block',
    params: ['blockId', 'inputName', 'entityId', 'kind'],
    targets: ['page'],
  },
  {
    code: 'block.content_insufficient',
    severity: 'error',
    stage: 'publish',
    segment: 'block',
    params: ['blockId', 'inputName', 'actual', 'min'],
    targets: ['page'],
  },
  {
    code: 'block.empty',
    severity: 'warning',
    stage: 'publish',
    segment: 'block',
    params: ['blockId', 'inputName', 'mode'],
    targets: ['page'],
  },
  {
    code: 'block.overflow',
    severity: 'error',
    stage: 'publish',
    segment: 'block',
    params: ['blockId', 'inputName', 'actual', 'max'],
    targets: ['page'],
  },
  {
    code: 'block.fallback_unconfirmed',
    severity: 'error',
    stage: 'publish',
    segment: 'block',
    params: ['blockId', 'inputName', 'reason'],
    targets: ['page'],
  },
  {
    code: 'migration.edit_conflict',
    severity: 'error',
    stage: 'save',
    segment: 'migration',
    params: ['migrationId', 'actualSha256'],
    targets: ['project', 'page'],
  },
];

const SPEC_BY_CODE: ReadonlyMap<string, DiagnosticSpec> = new Map(
  VALIDATION_CODES.map((spec): [string, DiagnosticSpec] => [spec.code, spec]),
);

/** code → 契约条目。未知 code 返回 undefined。 */
export function getDiagnosticSpec(code: string): DiagnosticSpec | undefined {
  return SPEC_BY_CODE.get(code);
}

/** code → 严重级。未知 code 返回 undefined。 */
export function getSeverity(code: string): DiagnosticSeverity | undefined {
  return SPEC_BY_CODE.get(code)?.severity;
}

/** code → 检查时机。 */
export function getStage(code: string): DiagnosticStage | undefined {
  return SPEC_BY_CODE.get(code)?.stage;
}

/** code → 段名。 */
export function getSegment(code: string): DiagnosticSegment | undefined {
  return SPEC_BY_CODE.get(code)?.segment;
}

/** code → params 字段名（有序）。这就是「code → 字段」的查表入口。 */
export function getParamKeys(code: string): readonly string[] | undefined {
  return SPEC_BY_CODE.get(code)?.params;
}

/** code → 允许的 target.kind。 */
export function getTargetKinds(code: string): readonly TargetKind[] | undefined {
  return SPEC_BY_CODE.get(code)?.targets;
}

export function isKnownCode(code: string): boolean {
  return SPEC_BY_CODE.has(code);
}

/** 某个时机下的全部 code（按目录顺序）。 */
export function codesByStage(stage: DiagnosticStage): readonly string[] {
  return VALIDATION_CODES.filter((spec) => spec.stage === stage).map((spec) => spec.code);
}

/** 某个段名下的全部 code。 */
export function codesBySegment(segment: DiagnosticSegment): readonly string[] {
  return VALIDATION_CODES.filter((spec) => spec.segment === segment).map((spec) => spec.code);
}

function isParamValue(value: unknown): value is ParamValue {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    (Array.isArray(value) && value.every((item) => typeof item === 'string'))
  );
}

function assertParams(
  code: string,
  spec: DiagnosticSpec,
  params: Readonly<Record<string, unknown>>,
): void {
  const actual = Object.keys(params).sort();
  const expected = [...spec.params].sort();
  const sameKeys =
    actual.length === expected.length && actual.every((key, index) => key === expected[index]);
  if (!sameKeys) {
    throw new Error(
      `diagnostic ${code}: params keys must be [${spec.params.join(', ')}], got [${actual.join(', ')}]`,
    );
  }
  for (const key of expected) {
    if (!isParamValue(params[key])) {
      throw new Error(
        `diagnostic ${code}: param ${key} must be string | number | boolean | string[]`,
      );
    }
  }
}

/**
 * 按 code 表构造诊断：severity 从表里取，params 键集与 target.kind 都校验。
 * code 或参数不合法是编程错误（不是用户数据错误），直接抛。
 */
export function createDiagnostic(input: {
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly target: DiagnosticTarget;
  readonly evidence?: Diagnostic['evidence'];
}): Diagnostic {
  const spec = getDiagnosticSpec(input.code);
  if (spec === undefined) {
    throw new Error(`unknown diagnostic code: ${input.code}`);
  }
  assertParams(input.code, spec, input.params);
  if (!spec.targets.includes(input.target.kind)) {
    throw new Error(
      `diagnostic ${input.code}: target.kind must be one of [${spec.targets.join(', ')}], got ${input.target.kind}`,
    );
  }
  const params: Record<string, ParamValue> = {};
  for (const key of spec.params) {
    const value = input.params[key];
    if (value !== undefined) {
      params[key] = value as ParamValue;
    }
  }
  return {
    code: spec.code,
    severity: spec.severity,
    params,
    target: { kind: input.target.kind, id: input.target.id },
    ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
  };
}

/** 接收外部诊断（规则返回值 / 缓存结论）：校验并补齐 severity。 */
export function adoptDiagnostic(like: DiagnosticLike): Diagnostic {
  return createDiagnostic({
    code: like.code,
    params: like.params,
    target: like.target,
    ...(like.evidence === undefined ? {} : { evidence: like.evidence }),
  });
}

function canonicalParams(params: DiagnosticParams): string {
  const keys = Object.keys(params).sort();
  return JSON.stringify(keys.map((key) => [key, params[key]]));
}

/** 同一 code 同 target 同 params 视为重复（M07-R05）；保留首次出现顺序。 */
export function aggregateDiagnostics(list: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const output: Diagnostic[] = [];
  for (const diagnostic of list) {
    const key = `${diagnostic.code}\u0000${diagnostic.target.kind}\u0000${diagnostic.target.id}\u0000${canonicalParams(diagnostic.params)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(diagnostic);
  }
  return output;
}

export interface DiagnosticCounts {
  readonly error: number;
  readonly warning: number;
  readonly info: number;
  readonly total: number;
}

export function countDiagnostics(list: readonly Diagnostic[]): DiagnosticCounts {
  let error = 0;
  let warning = 0;
  let info = 0;
  for (const diagnostic of list) {
    if (diagnostic.severity === 'error') {
      error += 1;
    } else if (diagnostic.severity === 'warning') {
      warning += 1;
    } else {
      info += 1;
    }
  }
  return { error, warning, info, total: error + warning + info };
}

/** 检查级别（packages.md §5.7）。 */
export type CheckLevel = 'save' | 'publish';

/**
 * error 是否拦当前级别：
 * - 保存：所有 error 都拦（写入单元是该实体）。
 * - 发布：`build.*` 与 `block.*` 拦整站发布；其余 error 的语义是「该件不进产物」。
 */
export function isBlocking(diagnostic: Diagnostic, level: CheckLevel): boolean {
  if (diagnostic.severity !== 'error') {
    return false;
  }
  const seg = getSegment(diagnostic.code);
  return level === 'save' || seg === 'build' || seg === 'block';
}

export interface BlockingItem {
  readonly code: string;
  readonly target: DiagnosticTarget;
  /** 被拦的级别。 */
  readonly gate: CheckLevel;
  /** entity：该实体/改动被拦；site：整站发布被拦。 */
  readonly scope: 'entity' | 'site';
  /** 本次是否真的拦下（只读模式下为 false）。 */
  readonly blocked: boolean;
  /** 只读模式下「本应拦下」；可写模式下为 false。 */
  readonly wouldBlock: boolean;
  /**
   * 升级依据（D-038 / ADR-0052）：`work.series_single_member` 在发布级命中「曾公开
   * 作品集」时由 warning 升级成逐件阻塞，这里记升级原因。常规阻塞（码表 error、
   * schema 错误）不带本字段——T7 契约测试断言它只在 publish 级出现。
   */
  readonly reason?: 'previously-published';
}

export interface ExcludedItem {
  readonly code: string;
  readonly target: DiagnosticTarget;
  /** 发布语境下该实体不进产物；不是整站拒绝。 */
  readonly reason: 'entity-not-in-artifact';
}

export type ReportItem =
  | { readonly kind: 'diagnostic'; readonly diagnostic: Diagnostic }
  | { readonly kind: 'schema'; readonly issue: SchemaIssue };

/** 统一报告（packages.md §5.7 的 `CheckReport` 子集；退出码不在本包）。 */
export interface CheckReport {
  readonly level: CheckLevel;
  readonly diagnostics: readonly Diagnostic[];
  readonly schemaIssues: readonly SchemaIssue[];
  readonly items: readonly ReportItem[];
  readonly blocking: readonly BlockingItem[];
  readonly excluded: readonly ExcludedItem[];
  readonly counts: DiagnosticCounts;
  readonly schemaCount: number;
}

export interface AssembleReportInput {
  readonly level: CheckLevel;
  readonly diagnostics?: readonly DiagnosticLike[];
  readonly schemaIssues?: readonly SchemaIssue[];
  /** 只读模式：error 保留 error 并标记 wouldBlock，不降级、不清空。 */
  readonly readOnly?: boolean;
  /**
   * 上一版进了产物的作品 id 集（ADR-0052 §2.2-1，由读盘层投影后注入；本包不读盘）。
   * 发布级装配时，`work.series_single_member` 且 `params.workId` 命中该集的结论不再走
   * warning 直通路径，改记 `blocking[]`（`reason: 'previously-published'`，逐件阻塞、
   * 其余照常）。缺省 / 空集 = 无事实（首次发布、记录缺失损坏）⇒ 不升级任何结论；
   * 保存级传入也不生效（升级只在 level === 'publish' 发生）。
   */
  readonly previouslyPublishedWorkIds?: readonly string[];
}

const SCHEMA_ISSUE_TARGET: DiagnosticTarget = { kind: 'project', id: 'project.json' };

/**
 * 装配统一报告：schema 错误 + 规则诊断 → 一张列表 + 分级阻塞 + 去重计数。
 * 输入诊断必须能被现行 code 表解释（未知 code / 参数不合法直接抛，属于程序 bug）。
 */
export function assembleReport(input: AssembleReportInput): CheckReport {
  const readOnly = input.readOnly ?? false;
  const schemaIssues = input.schemaIssues ?? [];
  const publishedWorkIds = new Set(input.previouslyPublishedWorkIds ?? []);
  const diagnostics = aggregateDiagnostics(
    (input.diagnostics ?? []).map((item) => adoptDiagnostic(item)),
  );

  const blocking: BlockingItem[] = [];
  const excluded: ExcludedItem[] = [];

  for (const issue of schemaIssues) {
    blocking.push({
      code: issue.code,
      target: SCHEMA_ISSUE_TARGET,
      gate: input.level,
      scope: 'site',
      blocked: !readOnly,
      wouldBlock: readOnly,
    });
  }

  for (const diagnostic of diagnostics) {
    // 升级分支（ADR-0052 §2.2-2 / D-038）：「曾公开的一图组照」在发布级不再按 warning
    // 直通，改记逐件阻塞。判断发生在 adoptDiagnostic 之后——code 表已校验过 params 键集，
    // 走到这里 workId 必然是合法参数值；升级只是装配层结论改记，不改码表、不造新 code。
    if (
      input.level === 'publish' &&
      diagnostic.code === 'work.series_single_member' &&
      typeof diagnostic.params['workId'] === 'string' &&
      publishedWorkIds.has(diagnostic.params['workId'])
    ) {
      blocking.push({
        code: diagnostic.code,
        target: diagnostic.target,
        gate: 'publish',
        scope: 'entity',
        blocked: !readOnly,
        wouldBlock: readOnly,
        reason: 'previously-published',
      });
      continue;
    }
    if (diagnostic.severity !== 'error') {
      continue;
    }
    if (
      input.level === 'publish' &&
      getSegment(diagnostic.code) !== 'build' &&
      getSegment(diagnostic.code) !== 'block'
    ) {
      excluded.push({
        code: diagnostic.code,
        target: diagnostic.target,
        reason: 'entity-not-in-artifact',
      });
      continue;
    }
    blocking.push({
      code: diagnostic.code,
      target: diagnostic.target,
      gate: input.level,
      scope: input.level === 'publish' ? 'site' : 'entity',
      blocked: !readOnly,
      wouldBlock: readOnly,
    });
  }

  const items: ReportItem[] = [
    ...diagnostics.map((diagnostic): ReportItem => ({ kind: 'diagnostic', diagnostic })),
    ...schemaIssues.map((issue): ReportItem => ({ kind: 'schema', issue })),
  ];

  return {
    level: input.level,
    diagnostics,
    schemaIssues,
    items,
    blocking,
    excluded,
    counts: countDiagnostics(diagnostics),
    schemaCount: schemaIssues.length,
  };
}

/** zod issue → schema 错误（没有 code 表条目，走解析失败通道）。 */
export function fromZodIssues(issues: readonly ZodIssueLike[]): SchemaIssue[] {
  return issues.map((issue) => {
    const path = issue.path.map((part) => String(part)).join('.');
    return {
      code: 'schema.invalid' as const,
      path,
      ...(issue.expected === undefined ? {} : { expected: issue.expected }),
      ...(issue.received === undefined ? {} : { received: issue.received }),
    };
  });
}
export { blockReferenceDiagnostics } from './block-references.js';
