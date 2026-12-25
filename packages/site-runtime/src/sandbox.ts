import { createContext, runInContext } from 'node:vm';

import { diagnostic } from './diagnostics.js';
import { fail, ok } from './result.js';
import type { Result } from './result.js';

/**
 * 受控渲染脚本的沙箱（template-contract §12；D-072 的 React 例外之外不再引第二套运行时）。
 *
 * 与 §12 原文的差异（A-03）：契约写 `worker_threads`，但 ADR-0016 / 任务书要求用 `node:vm`；
 * 本实现用独立 vm context + 静态能力扫描 + 执行超时满足 §12 的七条约束，不提供 `fs` /
 * `net` / `child_process` / `process` / `require` / `console`。
 *
 * 定位：静态扫描是**契约守卫**（命中即拒绝并留档），不是通用安全边界。
 */
const DEFAULT_TIMEOUT_MS = 5000;

/** 诊断里指向的文件名（template-contract §3.1：模板目录内的 `renderer.mjs`）。 */
const RENDERER_TARGET = 'renderer.mjs';

/**
 * 禁用能力（§12）：静态命中即拒绝，不在运行时试探。
 *
 * `fs` / `net` 用词边界匹配，避免把 `offsets`、`planet` 这类普通标识符误判为逃逸；
 * `require(` 放在最前，`require('fs')` 会以更具体的 `require(` 报出。
 */
const FORBIDDEN_CAPABILITIES: readonly { capability: string; pattern: RegExp }[] = [
  { capability: 'require(', pattern: /require\s*\(/ },
  { capability: 'process', pattern: /\bprocess\b/ },
  { capability: 'globalThis', pattern: /\bglobalThis\b/ },
  { capability: 'import(', pattern: /\bimport\s*\(/ },
  { capability: 'eval(', pattern: /\beval\s*\(/ },
  { capability: 'Function(', pattern: /\bFunction\s*\(/ },
  { capability: 'constructor', pattern: /\bconstructor\b/ },
  { capability: '__proto__', pattern: /\b__proto__\b/ },
  { capability: 'prototype', pattern: /\bprototype\b/ },
  { capability: 'WebAssembly', pattern: /\bWebAssembly\b/ },
  { capability: 'Reflect', pattern: /\bReflect\b/ },
  { capability: 'Proxy', pattern: /\bProxy\b/ },
  { capability: 'Promise', pattern: /\bPromise\b/ },
  { capability: 'async', pattern: /\basync\b/ },
  { capability: 'fetch', pattern: /\bfetch\b/ },
  { capability: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { capability: 'fs', pattern: /\bfs\b/ },
  { capability: 'net', pattern: /\bnet\b/ },
  { capability: 'child_process', pattern: /\bchild_process\b/ },
  { capability: '__dirname', pattern: /\b__dirname\b/ },
  { capability: '__filename', pattern: /\b__filename\b/ },
];

/** 脚本的返回值形状；`status` 只在本文件与沙箱内的包装函数之间约定。 */
type RendererOutcome =
  { status: 'ok'; output: string } | { status: 'missing-render' } | { status: 'non-string' };

function isRendererOutcome(value: unknown): value is RendererOutcome {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { status?: unknown; output?: unknown };
  if (candidate.status === 'ok') {
    return typeof candidate.output === 'string';
  }
  return candidate.status === 'missing-render' || candidate.status === 'non-string';
}

/** vm 的超时是唯一能中止死循环的手段；`code` 是 Node 的稳定标识。 */
function isTimeoutError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
  );
}

function escapeDiagnostic(templateId: string, capability: string): ReturnType<typeof diagnostic> {
  return diagnostic({
    code: 'template.renderer_escape',
    params: { templateId, capability },
    target: { kind: 'artifact', id: RENDERER_TARGET },
  });
}

/** 脚本能跑但结果不合契约的稳定原因：诊断文案按值分支（diagnostics.md §6）。 */
export type RendererFailureReason =
  'syntax' | 'render.missing' | 'render.return' | 'script.result' | 'data.not-serializable';

/** 脚本能跑但结果不合契约：`renderer_invalid`。 */
function invalidDiagnostic(
  templateId: string,
  reason: RendererFailureReason,
): ReturnType<typeof diagnostic> {
  return diagnostic({
    code: 'template.renderer_invalid',
    params: { templateId, reason },
    target: { kind: 'artifact', id: RENDERER_TARGET },
  });
}

function timeoutDiagnostic(templateId: string, ms: number): ReturnType<typeof diagnostic> {
  return diagnostic({
    code: 'template.renderer_timeout',
    params: { templateId, ms, scope: 'renderer' },
    target: { kind: 'artifact', id: RENDERER_TARGET },
  });
}

/** 超时只接受有限正数；缺省/非法值退到 §12 的 5s。 */
function resolveTimeout(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.floor(value);
}

/**
 * vm context 里抛出的 `SyntaxError` 来自另一个 realm，`instanceof SyntaxError` 不成立；
 * 这里按 `name` 认，编译期的语法错误才能稳定落到 `reason: 'syntax'`。
 */
function isSyntaxErrorLike(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'SyntaxError')
  );
}

/**
 * 包装脚本：`render(data)` 是唯一入口，`data` 在沙箱内用 `JSON.parse` 重建（深拷贝，
 * 不把宿主对象带进去）；`render` 的返回值必须是字符串，否则算逃逸。
 *
 * 用 `(function () { … })()` 包住，是为了让 `const render = …` 与 `function render` 都能被
 * 后面的调用看到，也让 `'use strict'` 覆盖用户脚本（`this` 不是全局对象）。
 */
function buildSource(script: string, dataJson: string): string {
  const literal = JSON.stringify(dataJson);
  return [
    '(function () {',
    "'use strict';",
    // Node 22+ 的 vm context 自带 console（Node 20 没有）；显式遮蔽，脚本行为不随 Node 版本变。
    'var console = void 0;',
    `var __data = JSON.parse(${literal});`,
    script,
    "if (typeof render !== 'function') { var __missing = Object.create(null); __missing.status = 'missing-render'; return __missing; }",
    'var __output = render(__data);',
    "var __result = Object.create(null); if (typeof __output === 'string') { __result.status = 'ok'; __result.output = __output; } else { __result.status = 'non-string'; } return __result;",
    '})()',
  ].join('\n');
}

/**
 * 在受控沙箱里执行模板的 `renderer.mjs`，返回它产出的 HTML/SVG 片段（§12）。
 *
 * 失败一律走 `Result`：静态命中禁用能力 / 非字符串返回 / 语法错误 / 超时都有诊断；
 * 超时不是“脚本太慢”，是拒绝执行（`template.renderer_timeout`）。
 */
export function runRendererScript(
  script: string,
  data: unknown,
  opts: { templateId: string; timeoutMs?: number },
): Promise<Result<string>> {
  const { templateId } = opts;
  const forbidden = FORBIDDEN_CAPABILITIES.find((entry) => entry.pattern.test(script));
  if (forbidden !== undefined) {
    return Promise.resolve(fail([escapeDiagnostic(templateId, forbidden.capability)]));
  }

  let dataJson: string;
  try {
    dataJson = JSON.stringify(data) ?? 'null';
  } catch {
    // 数据本身不可 JSON 化：无法深拷贝，按脚本结果不合契约处理，而不是把宿主对象塞进沙箱。
    return Promise.resolve(fail([invalidDiagnostic(templateId, 'data.not-serializable')]));
  }

  const timeoutMs = resolveTimeout(opts.timeoutMs);
  // `Object.create(null)` 的静态类型是 any；收窄成空字典，避免把 any 带进 vm API。
  const sandbox = Object.create(null) as Record<string, never>;
  const context = createContext(sandbox, {
    microtaskMode: 'afterEvaluate',
    codeGeneration: { strings: false, wasm: false },
  });
  try {
    const outcome: unknown = runInContext(buildSource(script, dataJson), context, {
      timeout: timeoutMs,
    });
    if (!isRendererOutcome(outcome)) {
      return Promise.resolve(fail([invalidDiagnostic(templateId, 'script.result')]));
    }
    if (outcome.status === 'ok') {
      return Promise.resolve(ok(outcome.output));
    }
    return Promise.resolve(
      fail([
        invalidDiagnostic(
          templateId,
          outcome.status === 'missing-render' ? 'render.missing' : 'render.return',
        ),
      ]),
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      return Promise.resolve(fail([timeoutDiagnostic(templateId, timeoutMs)]));
    }
    return Promise.resolve(
      fail([invalidDiagnostic(templateId, isSyntaxErrorLike(error) ? 'syntax' : 'script.result')]),
    );
  }
}
