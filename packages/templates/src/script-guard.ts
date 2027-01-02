/**
 * 站点私有自定义板块轻量交互脚本（`script.mjs`）AST 静态安全检查器（ADR-0093 / D-281）。
 *
 * 复用仓库已安装的 TypeScript 编译器语法树接口（不引入第三方依赖），强制执行：
 * 1. UTF-8 合法性与 32 KB 单文件体积上限；
 * 2. 仅允许单文件标准 ESM 导出 `init({ root, inputs, params, signal, reducedMotion })` 函数，
 *    禁止 import / export ... from / 动态 import() / import.meta / require；
 * 3. 拦截网络请求、动态执行代码字符串、存储读写、跨页/高危 DOM 操作及下标/解构/别名绕过。
 */

import { createHash } from 'node:crypto';
import { TS_CJS_SHIM_READY } from './ts-cjs-shim.js';
import ts from 'typescript';

export const MAX_CUSTOM_BLOCK_SCRIPT_BYTES = 32 * 1024;

export type ScriptGuardReason =
  | 'script-invalid-utf8'
  | 'script-too-large'
  | 'script-syntax-error'
  | 'script-import-forbidden'
  | 'script-missing-init'
  | 'script-forbidden-network'
  | 'script-forbidden-eval'
  | 'script-forbidden-dom'
  | 'script-forbidden-storage'
  | 'script-dynamic-global-access'
  | 'script-forbidden-api';

export interface ScriptGuardViolation {
  readonly reason: ScriptGuardReason;
  readonly detail: string;
  readonly line: number;
  readonly column: number;
}

export type ScriptGuardResult =
  | {
      readonly ok: true;
      readonly source: string;
      readonly bytes: number;
      readonly sha256: string;
    }
  | {
      readonly ok: false;
      readonly violations: readonly ScriptGuardViolation[];
    };

const NETWORK_IDENTIFIERS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'ActiveXObject',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'BroadcastChannel',
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'importScripts',
]);

const EVAL_IDENTIFIERS = new Set([
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
]);

const STORAGE_IDENTIFIERS = new Set([
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'cookieStore',
  'webkitStorageInfo',
]);

const SENSITIVE_HOST_IDENTIFIERS = new Set([
  ...STORAGE_IDENTIFIERS,
  'navigator',
  'location',
  'history',
]);

const FORBIDDEN_RUNTIME_APIS = new Set(['DOMParser', 'Reflect', 'Proxy', 'Image', 'Audio']);

const FORBIDDEN_OBJECT_REFLECTION_METHODS = new Set([
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors',
  'getPrototypeOf',
  'setPrototypeOf',
]);

const OBJECT_ENUMERATION_METHODS = new Set(['entries', 'values', 'keys']);

const SENSITIVE_DOM_METHODS = new Set([
  'createElement',
  'createElementNS',
  'setAttribute',
  'setAttributeNS',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'parseHTMLUnsafe',
  'createContextualFragment',
  'write',
  'writeln',
  'open',
  'execCommand',
]);

const FUNCTION_WRAP_METHODS = new Set(['bind', 'call', 'apply']);

const GLOBAL_OBJECT_IDENTIFIERS = new Set([
  'window',
  'globalThis',
  'self',
  'top',
  'parent',
  'frames',
]);

const FORBIDDEN_DOM_PROPERTIES = new Set([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'parseHTMLUnsafe',
  'createContextualFragment',
  'srcdoc',
  'execCommand',
]);

const WRITE_DOM_METHODS = new Set(['write', 'writeln']);

const DOM_ELEMENT_METHODS = new Set([
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'querySelector',
  'querySelectorAll',
  'closest',
  'getElementById',
  'appendChild',
  'removeChild',
  'replaceChild',
  'insertBefore',
  'append',
  'prepend',
  'remove',
  'setAttribute',
  'setAttributeNS',
  'getAttribute',
  'hasAttribute',
  'removeAttribute',
  'focus',
  'blur',
  'click',
  'getRootNode',
  'getBoundingClientRect',
  'cloneNode',
]);

const DOM_RETURNING_METHODS = new Set([
  'querySelector',
  'closest',
  'getElementById',
  'createElement',
  'createElementNS',
]);

const DOM_RETURNING_PROPERTIES = new Set([
  'parentElement',
  'parentNode',
  'firstElementChild',
  'lastElementChild',
  'nextElementSibling',
  'previousElementSibling',
  'target',
  'currentTarget',
  'relatedTarget',
]);

const FORBIDDEN_DOCUMENT_PROPERTIES = new Set([
  'write',
  'writeln',
  'open',
  'close',
  'domain',
  'execCommand',
  'cookie',
  'location',
  'defaultView',
]);

const FORBIDDEN_GLOBAL_PROPERTIES = new Set([
  ...NETWORK_IDENTIFIERS,
  ...EVAL_IDENTIFIERS,
  ...STORAGE_IDENTIFIERS,
  ...FORBIDDEN_RUNTIME_APIS,
  ...GLOBAL_OBJECT_IDENTIFIERS,
  'setTimeout',
  'setInterval',
  'open',
  'location',
  'history',
  'navigator',
  'document',
  'cookie',
  'write',
  'writeln',
  'execCommand',
  'require',
]);

const FORBIDDEN_HTML_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'link',
  'style',
  'base',
  'meta',
  'form',
  'template',
  'set',
  'animate',
  'animatetransform',
  'animatemotion',
  'mpath',
]);

const FORBIDDEN_SET_ATTRIBUTES = new Set(['srcdoc', 'formaction', 'action']);

const PROTOTYPE_ESCAPE_PROPERTIES = new Set(['constructor', '__proto__']);

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isDirectCallCallee(node: ts.Expression): boolean {
  let current: ts.Node = node;
  while (current.parent !== undefined && ts.isParenthesizedExpression(current.parent)) {
    current = current.parent;
  }
  return (
    current.parent !== undefined &&
    ts.isCallExpression(current.parent) &&
    current.parent.expression === current
  );
}

function reasonForForbiddenGlobalProperty(prop: string): ScriptGuardReason {
  if (GLOBAL_OBJECT_IDENTIFIERS.has(prop)) {
    return 'script-dynamic-global-access';
  }
  if (prop === 'setTimeout' || prop === 'setInterval') {
    return 'script-forbidden-eval';
  }
  return reasonForMemberName(prop) ?? 'script-forbidden-dom';
}

function extractStaticString(
  node: ts.Expression,
  staticStrings?: ReadonlyMap<string, string>,
): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isIdentifier(node) && staticStrings?.has(node.text)) {
    return staticStrings.get(node.text) ?? null;
  }
  if (ts.isParenthesizedExpression(node)) {
    return extractStaticString(node.expression, staticStrings);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = extractStaticString(node.left, staticStrings);
    const right = extractStaticString(node.right, staticStrings);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  if (ts.isCallExpression(node) && node.arguments.length <= 1) {
    const callee = unwrapParens(node.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'join' &&
      ts.isArrayLiteralExpression(unwrapParens(callee.expression))
    ) {
      const arr = unwrapParens(callee.expression) as ts.ArrayLiteralExpression;
      const sepArg = node.arguments[0];
      const sep = sepArg === undefined ? ',' : extractStaticString(sepArg, staticStrings);
      if (sep !== null) {
        const parts: string[] = [];
        for (const elem of arr.elements) {
          if (ts.isSpreadElement(elem) || ts.isOmittedExpression(elem)) {
            return null;
          }
          const part = extractStaticString(elem, staticStrings);
          if (part === null) {
            return null;
          }
          parts.push(part);
        }
        return parts.join(sep);
      }
    }
  }
  return null;
}

function getMemberName(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  staticStrings?: ReadonlyMap<string, string>,
): string | null {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  return extractStaticString(node.argumentExpression, staticStrings);
}

function collectBindingIdentifiers(name: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(name)) {
    out.push(name.text);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) {
        collectBindingIdentifiers(element.name, out);
      }
    }
  }
}

function collectAssignmentIdentifiers(target: ts.Expression, out: string[]): void {
  const unwrapped = unwrapParens(target);
  if (ts.isIdentifier(unwrapped)) {
    out.push(unwrapped.text);
  } else if (ts.isObjectLiteralExpression(unwrapped)) {
    for (const prop of unwrapped.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) {
        out.push(prop.name.text);
      } else if (ts.isPropertyAssignment(prop)) {
        collectAssignmentIdentifiers(prop.initializer, out);
      } else if (ts.isSpreadAssignment(prop)) {
        collectAssignmentIdentifiers(prop.expression, out);
      }
    }
  } else if (ts.isArrayLiteralExpression(unwrapped)) {
    for (const element of unwrapped.elements) {
      if (ts.isSpreadElement(element)) {
        collectAssignmentIdentifiers(element.expression, out);
      } else {
        collectAssignmentIdentifiers(element, out);
      }
    }
  }
}

function isGetRootNodeCall(
  node: ts.Expression,
  staticStrings?: ReadonlyMap<string, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (!ts.isCallExpression(unwrapped)) {
    return false;
  }
  const callee = unwrapParens(unwrapped.expression);
  if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
    return getMemberName(callee, staticStrings) === 'getRootNode';
  }
  return false;
}

function isEventParamRef(
  node: ts.Identifier,
  eventParamScopes: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isFunctionDeclaration(current) ||
      ts.isMethodDeclaration(current)
    ) {
      if (eventParamScopes.get(current) === node.text) {
        return true;
      }
      if (
        current.parameters.some((p) => {
          const names: string[] = [];
          collectBindingIdentifiers(p.name, names);
          return names.includes(node.text);
        })
      ) {
        return false;
      }
      if (ts.isFunctionDeclaration(current) && current.name?.text === node.text) {
        return false;
      }
    } else if (ts.isBlock(current) || ts.isSourceFile(current)) {
      for (const stmt of current.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            const names: string[] = [];
            collectBindingIdentifiers(decl.name, names);
            if (names.includes(node.text)) {
              return false;
            }
          }
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === node.text) {
          return false;
        }
      }
    }
    current = current.parent;
  }
  return false;
}

function isEventViewExpression(
  node: ts.Expression,
  eventParamScopes: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
  staticStrings?: ReadonlyMap<string, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (!ts.isPropertyAccessExpression(unwrapped) && !ts.isElementAccessExpression(unwrapped)) {
    return false;
  }
  if (getMemberName(unwrapped, staticStrings) !== 'view') {
    return false;
  }
  const host = unwrapParens(unwrapped.expression);
  return ts.isIdentifier(host) && isEventParamRef(host, eventParamScopes);
}

function unwrapParens(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isFunctionLikeInitializer(node: ts.Expression | undefined): boolean {
  if (node === undefined) {
    return false;
  }
  const unwrapped = unwrapParens(node);
  return ts.isFunctionExpression(unwrapped) || ts.isArrowFunction(unwrapped);
}

function isDangerousSchemeUri(rawValue: string): boolean {
  let compact = '';
  for (let index = 0; index < rawValue.length; index += 1) {
    const code = rawValue.charCodeAt(index);
    const ch = rawValue[index]!;
    if (code > 0x1f && code !== 0x7f && !/\s/u.test(ch)) {
      compact += ch;
    }
  }
  return /^(?:javascript|vbscript|data):/i.test(compact);
}

function isGlobalRootIdentifier(
  node: ts.Expression,
  globalAliases: ReadonlySet<string> = GLOBAL_OBJECT_IDENTIFIERS,
  documentAliases?: ReadonlySet<string>,
  staticStrings?: ReadonlyMap<string, string>,
  eventParamScopes?: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (ts.isIdentifier(unwrapped) && globalAliases.has(unwrapped.text)) {
    return true;
  }
  if (
    eventParamScopes !== undefined &&
    isEventViewExpression(unwrapped, eventParamScopes, staticStrings)
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
    const name = getMemberName(unwrapped, staticStrings);
    if (
      (name === 'self' || name === 'top' || name === 'parent' || name === 'frames') &&
      isGlobalRootIdentifier(
        unwrapped.expression,
        globalAliases,
        documentAliases,
        staticStrings,
        eventParamScopes,
      )
    ) {
      return true;
    }
    if (
      name === 'defaultView' &&
      isDocumentLikeExpression(unwrapped.expression, documentAliases, staticStrings)
    ) {
      return true;
    }
  }
  return false;
}

function isDocumentLikeExpression(
  node: ts.Expression,
  documentAliases?: ReadonlySet<string>,
  staticStrings?: ReadonlyMap<string, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (
    ts.isIdentifier(unwrapped) &&
    (unwrapped.text === 'document' || (documentAliases?.has(unwrapped.text) ?? false))
  ) {
    return true;
  }
  if (isGetRootNodeCall(unwrapped, staticStrings)) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
    const name = getMemberName(unwrapped, staticStrings);
    return name === 'ownerDocument' || name === 'document';
  }
  return false;
}

function isSensitiveHostExpression(
  node: ts.Expression,
  globalAliases: ReadonlySet<string>,
  documentAliases: ReadonlySet<string>,
  sensitiveAliases: ReadonlySet<string>,
  staticStrings?: ReadonlyMap<string, string>,
  eventParamScopes?: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (ts.isIdentifier(unwrapped)) {
    return (
      globalAliases.has(unwrapped.text) ||
      documentAliases.has(unwrapped.text) ||
      sensitiveAliases.has(unwrapped.text)
    );
  }
  if (
    isGlobalRootIdentifier(
      unwrapped,
      globalAliases,
      documentAliases,
      staticStrings,
      eventParamScopes,
    ) ||
    isDocumentLikeExpression(unwrapped, documentAliases, staticStrings)
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
    const name = getMemberName(unwrapped, staticStrings);
    return name !== null && (SENSITIVE_HOST_IDENTIFIERS.has(name) || name === 'defaultView');
  }
  return false;
}

function isDomNodeExpression(
  node: ts.Expression,
  domAliases: ReadonlySet<string>,
  staticStrings?: ReadonlyMap<string, string>,
  eventParamScopes?: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (ts.isIdentifier(unwrapped)) {
    return domAliases.has(unwrapped.text);
  }
  if (ts.isCallExpression(unwrapped)) {
    const callee = unwrapParens(unwrapped.expression);
    if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
      const name = getMemberName(callee, staticStrings);
      return name !== null && DOM_RETURNING_METHODS.has(name);
    }
  }
  if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
    const name = getMemberName(unwrapped, staticStrings);
    if (name === null) {
      return false;
    }
    if (
      (name === 'target' || name === 'currentTarget' || name === 'relatedTarget') &&
      eventParamScopes !== undefined
    ) {
      const host = unwrapParens(unwrapped.expression);
      if (ts.isIdentifier(host) && isEventParamRef(host, eventParamScopes)) {
        return true;
      }
    }
    return (
      DOM_RETURNING_PROPERTIES.has(name) &&
      isDomNodeExpression(unwrapped.expression, domAliases, staticStrings, eventParamScopes)
    );
  }
  return false;
}

function isDomMethodExpression(
  node: ts.Expression,
  domAliases: ReadonlySet<string>,
  staticStrings?: ReadonlyMap<string, string>,
  eventParamScopes?: ReadonlyMap<ts.FunctionLikeDeclaration, string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (!ts.isPropertyAccessExpression(unwrapped) && !ts.isElementAccessExpression(unwrapped)) {
    return false;
  }
  const name = getMemberName(unwrapped, staticStrings);
  return (
    name !== null &&
    DOM_ELEMENT_METHODS.has(name) &&
    isDomNodeExpression(unwrapped.expression, domAliases, staticStrings, eventParamScopes)
  );
}

function isIdentifierDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) {
    return false;
  }
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isBindingElement(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return true;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === node) {
    return true;
  }
  if (ts.isMethodDeclaration(parent) && parent.name === node) {
    return true;
  }
  if (ts.isExportSpecifier(parent)) {
    return true;
  }
  return false;
}

function isExportedDeclaration(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  return (
    ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ??
    false
  );
}

function hasDefaultModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  return (
    ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) ??
    false
  );
}

function hasValidInitExport(sourceFile: ts.SourceFile): {
  readonly ok: boolean;
  readonly detail?: string;
  readonly node?: ts.Node;
} {
  const topLevelFunctions = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      topLevelFunctions.add(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          isFunctionLikeInitializer(declaration.initializer)
        ) {
          topLevelFunctions.add(declaration.name.text);
        }
      }
    }
  }

  let hasInitExport = false;
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      return { ok: false, detail: 'export default is not allowed; export init()', node: statement };
    }
    if (hasDefaultModifier(statement)) {
      return { ok: false, detail: 'export default is not allowed; export init()', node: statement };
    }
    if (ts.isFunctionDeclaration(statement) && isExportedDeclaration(statement)) {
      if (statement.name?.text !== 'init') {
        return {
          ok: false,
          detail: `only init() may be exported (found ${statement.name?.text ?? 'anonymous'})`,
          node: statement,
        };
      }
      hasInitExport = true;
    } else if (ts.isVariableStatement(statement) && isExportedDeclaration(statement)) {
      const declarations = statement.declarationList.declarations;
      if (declarations.length !== 1) {
        return { ok: false, detail: 'only export init() is allowed', node: statement };
      }
      const declaration = declarations[0];
      if (
        declaration === undefined ||
        !ts.isIdentifier(declaration.name) ||
        declaration.name.text !== 'init' ||
        !isFunctionLikeInitializer(declaration.initializer)
      ) {
        return { ok: false, detail: 'init must be exported as a function', node: statement };
      }
      hasInitExport = true;
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier === undefined) {
      if (statement.exportClause === undefined || !ts.isNamedExports(statement.exportClause)) {
        return { ok: false, detail: 'only named export init is allowed', node: statement };
      }
      const elements = statement.exportClause.elements;
      if (elements.length !== 1) {
        return { ok: false, detail: 'only init may be exported', node: statement };
      }
      const element = elements[0];
      if (element === undefined || element.name.text !== 'init') {
        return {
          ok: false,
          detail: `only init may be exported (found ${element?.name.text ?? 'unknown'})`,
          node: statement,
        };
      }
      const localName = (element.propertyName ?? element.name).text;
      if (!topLevelFunctions.has(localName)) {
        return { ok: false, detail: 'exported init must reference a function', node: statement };
      }
      hasInitExport = true;
    } else if (isExportedDeclaration(statement)) {
      return { ok: false, detail: 'only init() may be exported', node: statement };
    }
  }

  if (!hasInitExport) {
    return {
      ok: false,
      detail: 'missing exported init({ root, inputs, params, signal, reducedMotion }) function',
    };
  }
  return { ok: true };
}

function reasonForMemberName(name: string): ScriptGuardReason | null {
  if (NETWORK_IDENTIFIERS.has(name) || name === 'sendBeacon') {
    return 'script-forbidden-network';
  }
  if (EVAL_IDENTIFIERS.has(name) || PROTOTYPE_ESCAPE_PROPERTIES.has(name)) {
    return 'script-forbidden-eval';
  }
  if (STORAGE_IDENTIFIERS.has(name) || name === 'cookie') {
    return 'script-forbidden-storage';
  }
  if (FORBIDDEN_RUNTIME_APIS.has(name)) {
    return 'script-forbidden-api';
  }
  if (FORBIDDEN_DOM_PROPERTIES.has(name)) {
    return 'script-forbidden-dom';
  }
  return null;
}

/**
 * 静态检查站点自定义板块的 `script.mjs`。
 * 默认允许 UTF-8 文本且字节数不超过 32 KB 的单文件 ESM，必须导出 `init` 函数。
 */
export function validateCustomBlockScript(
  input: Uint8Array | string,
  options: { readonly maxBytes?: number } = {},
): ScriptGuardResult {
  const maxBytes = TS_CJS_SHIM_READY ? (options.maxBytes ?? MAX_CUSTOM_BLOCK_SCRIPT_BYTES) : 0;
  let bytes: Uint8Array;
  let source: string;

  if (typeof input === 'string') {
    source = input;
    bytes = new TextEncoder().encode(input);
  } else {
    bytes = input;
    try {
      source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
    } catch {
      return {
        ok: false,
        violations: [
          {
            reason: 'script-invalid-utf8',
            detail: 'script is not valid UTF-8',
            line: 1,
            column: 1,
          },
        ],
      };
    }
  }

  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      violations: [
        {
          reason: 'script-too-large',
          detail: `script size ${bytes.byteLength} exceeds ${maxBytes} bytes`,
          line: 1,
          column: 1,
        },
      ],
    };
  }

  const sourceFile = ts.createSourceFile(
    'script.mjs',
    source,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.JS,
  );
  const parseDiagnostics = (
    sourceFile as unknown as { readonly parseDiagnostics?: readonly ts.DiagnosticWithLocation[] }
  ).parseDiagnostics;
  if (parseDiagnostics !== undefined && parseDiagnostics.length > 0) {
    const first = parseDiagnostics[0]!;
    const pos = sourceFile.getLineAndCharacterOfPosition(first.start ?? 0);
    return {
      ok: false,
      violations: [
        {
          reason: 'script-syntax-error',
          detail: ts.flattenDiagnosticMessageText(first.messageText, ' '),
          line: pos.line + 1,
          column: pos.character + 1,
        },
      ],
    };
  }

  const violations: ScriptGuardViolation[] = [];
  const push = (reason: ScriptGuardReason, detail: string, node?: ts.Node): void => {
    const pos =
      node === undefined
        ? { line: 0, character: 0 }
        : sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push({
      reason,
      detail,
      line: pos.line + 1,
      column: pos.character + 1,
    });
  };

  const initCheck = hasValidInitExport(sourceFile);
  if (!initCheck.ok) {
    push('script-missing-init', initCheck.detail ?? 'missing init() export', initCheck.node);
  }

  const declaredCount = new Map<string, number>();
  const reassignedIds = new Set<string>();
  const eventParamScopes = new Map<ts.FunctionLikeDeclaration, string>();
  const domAliases = new Set<string>();

  const bumpDeclared = (name: string): void => {
    declaredCount.set(name, (declaredCount.get(name) ?? 0) + 1);
  };

  const scanBindings = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node)) {
      const names: string[] = [];
      collectBindingIdentifiers(node.name, names);
      const isConstList =
        ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0;
      for (const name of names) {
        bumpDeclared(name);
        if (!isConstList) {
          reassignedIds.add(name);
        }
      }
    } else if (ts.isParameter(node)) {
      const names: string[] = [];
      collectBindingIdentifiers(node.name, names);
      for (const name of names) {
        bumpDeclared(name);
        reassignedIds.add(name);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
      bumpDeclared(node.name.text);
    } else if (ts.isClassDeclaration(node) && node.name !== undefined) {
      bumpDeclared(node.name.text);
      reassignedIds.add(node.name.text);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const names: string[] = [];
      collectAssignmentIdentifiers(node.left, names);
      for (const name of names) {
        reassignedIds.add(name);
      }
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken) &&
      ts.isIdentifier(node.operand)
    ) {
      reassignedIds.add(node.operand.text);
    } else if (
      (ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
      ts.isIdentifier(node.initializer)
    ) {
      reassignedIds.add(node.initializer.text);
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (
        (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
        getMemberName(callee) === 'addEventListener'
      ) {
        const listenerArg = node.arguments[1];
        if (listenerArg !== undefined) {
          const unwrappedListener = unwrapParens(listenerArg);
          if (ts.isArrowFunction(unwrappedListener) || ts.isFunctionExpression(unwrappedListener)) {
            const firstParam = unwrappedListener.parameters[0];
            if (firstParam !== undefined && ts.isIdentifier(firstParam.name)) {
              eventParamScopes.set(unwrappedListener, firstParam.name.text);
            }
          }
        }
      }
    }
    ts.forEachChild(node, scanBindings);
  };
  ts.forEachChild(sourceFile, scanBindings);

  // 收集 init({ root }) 参数中的 root 绑定名，用于识别 DOM 节点接收方。
  const seedInitRootAlias = (fn: ts.FunctionLikeDeclaration): void => {
    const firstParam = fn.parameters[0];
    if (firstParam === undefined || !ts.isObjectBindingPattern(firstParam.name)) {
      return;
    }
    for (const element of firstParam.name.elements) {
      const propName =
        element.propertyName === undefined
          ? ts.isIdentifier(element.name)
            ? element.name.text
            : null
          : ts.isIdentifier(element.propertyName) || ts.isStringLiteral(element.propertyName)
            ? element.propertyName.text
            : null;
      if (propName === 'root' && ts.isIdentifier(element.name)) {
        domAliases.add(element.name.text);
      }
    }
  };
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'init') {
      seedInitRootAlias(statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === 'init' &&
          decl.initializer !== undefined
        ) {
          const initExpr = unwrapParens(decl.initializer);
          if (ts.isFunctionExpression(initExpr) || ts.isArrowFunction(initExpr)) {
            seedInitRootAlias(initExpr);
          }
        }
      }
    }
  }

  // 固定点收集不可变 const 字符串常量、已知安全函数名与函数值/动态下标别名。
  const staticStrings = new Map<string, string>();
  const knownFunctions = new Set<string>();
  const functionLikeIds = new Set<string>();
  const dynamicMemberAliases = new Set<string>();
  const isDynamicElementAccess = (expr: ts.Expression): boolean => {
    const unwrapped = unwrapParens(expr);
    return (
      ts.isElementAccessExpression(unwrapped) &&
      !ts.isNumericLiteral(unwrapParens(unwrapped.argumentExpression)) &&
      extractStaticString(unwrapped.argumentExpression, staticStrings) === null
    );
  };
  const isFunctionValueExpr = (expr: ts.Expression): boolean => {
    const unwrapped = unwrapParens(expr);
    if (ts.isFunctionExpression(unwrapped) || ts.isArrowFunction(unwrapped)) {
      return true;
    }
    if (ts.isIdentifier(unwrapped) && functionLikeIds.has(unwrapped.text)) {
      return true;
    }
    if (ts.isCallExpression(unwrapped)) {
      const callee = unwrapParens(unwrapped.expression);
      if (
        (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
        getMemberName(callee, staticStrings) === 'bind'
      ) {
        return true;
      }
    }
    return false;
  };
  let staticChanged = true;
  let staticPasses = 0;
  while (staticChanged && staticPasses < 6) {
    staticChanged = false;
    staticPasses += 1;
    const collectStatic = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
        const name = node.name.text;
        if (!functionLikeIds.has(name)) {
          functionLikeIds.add(name);
          staticChanged = true;
        }
        if (
          declaredCount.get(name) === 1 &&
          !reassignedIds.has(name) &&
          !knownFunctions.has(name)
        ) {
          knownFunctions.add(name);
          staticChanged = true;
        }
      } else if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined
      ) {
        const name = node.name.text;
        const unwrappedInit = unwrapParens(node.initializer);
        if (!functionLikeIds.has(name) && isFunctionValueExpr(unwrappedInit)) {
          functionLikeIds.add(name);
          staticChanged = true;
        }
        if (
          !dynamicMemberAliases.has(name) &&
          (isDynamicElementAccess(unwrappedInit) ||
            (ts.isIdentifier(unwrappedInit) && dynamicMemberAliases.has(unwrappedInit.text)))
        ) {
          dynamicMemberAliases.add(name);
          staticChanged = true;
        }
        if (declaredCount.get(name) === 1 && !reassignedIds.has(name)) {
          const str = extractStaticString(node.initializer, staticStrings);
          if (str !== null && !staticStrings.has(name)) {
            staticStrings.set(name, str);
            staticChanged = true;
          }
          if (
            !knownFunctions.has(name) &&
            (isFunctionLikeInitializer(unwrappedInit) ||
              (ts.isIdentifier(unwrappedInit) && knownFunctions.has(unwrappedInit.text)))
          ) {
            knownFunctions.add(name);
            staticChanged = true;
          }
        }
      } else if (
        ts.isBinaryExpression(node) &&
        isAssignmentOperator(node.operatorToken.kind) &&
        ts.isIdentifier(node.left)
      ) {
        const name = node.left.text;
        const unwrappedRight = unwrapParens(node.right);
        if (!functionLikeIds.has(name) && isFunctionValueExpr(unwrappedRight)) {
          functionLikeIds.add(name);
          staticChanged = true;
        }
        if (
          !dynamicMemberAliases.has(name) &&
          (isDynamicElementAccess(unwrappedRight) ||
            (ts.isIdentifier(unwrappedRight) && dynamicMemberAliases.has(unwrappedRight.text)))
        ) {
          dynamicMemberAliases.add(name);
          staticChanged = true;
        }
      }
      ts.forEachChild(node, collectStatic);
    };
    ts.forEachChild(sourceFile, collectStatic);
  }

  // 补充识别通过常量字符串调用的 addEventListener 回调事件参数。
  const scanEventParamsWithStrings = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (
        (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
        getMemberName(callee, staticStrings) === 'addEventListener'
      ) {
        const listenerArg = node.arguments[1];
        if (listenerArg !== undefined) {
          const unwrappedListener = unwrapParens(listenerArg);
          if (ts.isArrowFunction(unwrappedListener) || ts.isFunctionExpression(unwrappedListener)) {
            const firstParam = unwrappedListener.parameters[0];
            if (firstParam !== undefined && ts.isIdentifier(firstParam.name)) {
              eventParamScopes.set(unwrappedListener, firstParam.name.text);
            }
          }
        }
      }
    }
    ts.forEachChild(node, scanEventParamsWithStrings);
  };
  ts.forEachChild(sourceFile, scanEventParamsWithStrings);

  const globalAliases = new Set<string>(GLOBAL_OBJECT_IDENTIFIERS);
  const documentAliases = new Set<string>(['document']);
  const sensitiveAliases = new Set<string>(SENSITIVE_HOST_IDENTIFIERS);

  const classifyAliasExpr = (
    expr: ts.Expression,
  ): 'global' | 'document' | 'sensitive' | 'dom' | null => {
    const unwrapped = unwrapParens(expr);
    if (
      isGlobalRootIdentifier(
        unwrapped,
        globalAliases,
        documentAliases,
        staticStrings,
        eventParamScopes,
      )
    )
      return 'global';
    if (isDocumentLikeExpression(unwrapped, documentAliases, staticStrings)) return 'document';
    if (ts.isIdentifier(unwrapped) && sensitiveAliases.has(unwrapped.text)) {
      return 'sensitive';
    }
    if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
      const k = getMemberName(unwrapped, staticStrings);
      if (k !== null && SENSITIVE_HOST_IDENTIFIERS.has(k)) {
        return 'sensitive';
      }
    }
    if (isDomNodeExpression(unwrapped, domAliases, staticStrings, eventParamScopes)) {
      return 'dom';
    }
    return null;
  };

  const nextDestructureSourceKind = (
    sourceKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
    keyName: string | null,
  ): 'global' | 'document' | 'sensitive' | 'dom' | 'other' => {
    if (keyName === 'ownerDocument' || keyName === 'document') {
      return 'document';
    }
    if (keyName === 'defaultView' || keyName === 'view') {
      return 'global';
    }
    if (keyName !== null && GLOBAL_OBJECT_IDENTIFIERS.has(keyName) && sourceKind !== 'other') {
      return 'global';
    }
    if (keyName !== null && SENSITIVE_HOST_IDENTIFIERS.has(keyName)) {
      return 'sensitive';
    }
    if (keyName !== null && DOM_RETURNING_PROPERTIES.has(keyName) && sourceKind === 'dom') {
      return 'dom';
    }
    if (sourceKind === 'global' || sourceKind === 'document' || sourceKind === 'sensitive') {
      return 'sensitive';
    }
    return 'other';
  };

  // 预扫描固定点：收集变量声明、解构与赋值语句生成的 global/document/sensitive/dom 别名。
  let aliasChanged = true;
  let passes = 0;
  while (aliasChanged && passes < 6) {
    aliasChanged = false;
    passes += 1;
    const recordAliasKind = (
      id: string,
      kind: 'global' | 'document' | 'sensitive' | 'dom' | 'other' | null,
    ): void => {
      if (kind === 'global' && !globalAliases.has(id)) {
        globalAliases.add(id);
        aliasChanged = true;
      } else if (kind === 'document' && !documentAliases.has(id)) {
        documentAliases.add(id);
        aliasChanged = true;
      } else if (kind === 'sensitive' && !sensitiveAliases.has(id)) {
        sensitiveAliases.add(id);
        aliasChanged = true;
      } else if (kind === 'dom' && !domAliases.has(id)) {
        domAliases.add(id);
        aliasChanged = true;
      }
    };
    const collectBindingAliases = (
      pattern: ts.ObjectBindingPattern,
      sourceKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
    ): void => {
      for (const element of pattern.elements) {
        if (element.dotDotDotToken !== undefined) continue;
        let keyName: string | null = null;
        if (element.propertyName === undefined) {
          if (ts.isIdentifier(element.name)) keyName = element.name.text;
        } else if (
          ts.isIdentifier(element.propertyName) ||
          ts.isStringLiteral(element.propertyName)
        ) {
          keyName = element.propertyName.text;
        } else if (ts.isComputedPropertyName(element.propertyName)) {
          keyName = extractStaticString(element.propertyName.expression, staticStrings);
        }
        const nextKind = nextDestructureSourceKind(sourceKind, keyName);
        if (ts.isIdentifier(element.name)) {
          recordAliasKind(element.name.text, nextKind);
        } else if (ts.isObjectBindingPattern(element.name)) {
          collectBindingAliases(element.name, nextKind);
        }
      }
    };
    const collectObjectAssignAliases = (
      pattern: ts.ObjectLiteralExpression,
      sourceKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
    ): void => {
      for (const prop of pattern.properties) {
        if (ts.isSpreadAssignment(prop)) continue;
        let keyName: string | null = null;
        let targetExpr: ts.Expression | undefined;
        if (ts.isShorthandPropertyAssignment(prop)) {
          keyName = prop.name.text;
          targetExpr = prop.name;
        } else if (ts.isPropertyAssignment(prop)) {
          if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
            keyName = prop.name.text;
          } else if (ts.isComputedPropertyName(prop.name)) {
            keyName = extractStaticString(prop.name.expression, staticStrings);
          }
          targetExpr = unwrapParens(prop.initializer);
          if (
            ts.isBinaryExpression(targetExpr) &&
            targetExpr.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            targetExpr = unwrapParens(targetExpr.left);
          }
        }
        if (targetExpr === undefined) continue;
        const nextKind = nextDestructureSourceKind(sourceKind, keyName);
        if (ts.isIdentifier(targetExpr)) {
          recordAliasKind(targetExpr.text, nextKind);
        } else if (ts.isObjectLiteralExpression(targetExpr)) {
          collectObjectAssignAliases(targetExpr, nextKind);
        }
      }
    };
    const collectAliases = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name)) {
          recordAliasKind(node.name.text, classifyAliasExpr(node.initializer));
        } else if (ts.isObjectBindingPattern(node.name)) {
          collectBindingAliases(node.name, classifyAliasExpr(node.initializer) ?? 'other');
        }
      } else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
        const lhs = unwrapParens(node.left);
        if (ts.isIdentifier(lhs)) {
          recordAliasKind(lhs.text, classifyAliasExpr(node.right));
        } else if (ts.isObjectLiteralExpression(lhs)) {
          collectObjectAssignAliases(lhs, classifyAliasExpr(node.right) ?? 'other');
        }
      }
      ts.forEachChild(node, collectAliases);
    };
    ts.forEachChild(sourceFile, collectAliases);
  }

  const classifyTargetKind = (
    expr: ts.Expression,
  ): 'global' | 'document' | 'sensitive' | 'dom' | 'other' => {
    const unwrapped = unwrapParens(expr);
    if (
      isGlobalRootIdentifier(
        unwrapped,
        globalAliases,
        documentAliases,
        staticStrings,
        eventParamScopes,
      )
    ) {
      return 'global';
    }
    if (isDocumentLikeExpression(unwrapped, documentAliases, staticStrings)) {
      return 'document';
    }
    if (
      isSensitiveHostExpression(
        unwrapped,
        globalAliases,
        documentAliases,
        sensitiveAliases,
        staticStrings,
        eventParamScopes,
      )
    ) {
      return 'sensitive';
    }
    if (isDomNodeExpression(unwrapped, domAliases, staticStrings, eventParamScopes)) {
      return 'dom';
    }
    return 'other';
  };

  const inspectNestedAssignmentTarget = (
    target: ts.Expression,
    nextKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
  ): void => {
    let unwrapped = unwrapParens(target);
    if (
      ts.isBinaryExpression(unwrapped) &&
      unwrapped.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      unwrapped = unwrapParens(unwrapped.left);
    }
    if (ts.isObjectLiteralExpression(unwrapped)) {
      inspectObjectAssignmentPattern(unwrapped, nextKind);
    } else if (ts.isArrayLiteralExpression(unwrapped)) {
      for (const elem of unwrapped.elements) {
        if (!ts.isOmittedExpression(elem)) {
          inspectNestedAssignmentTarget(
            ts.isSpreadElement(elem) ? elem.expression : elem,
            nextKind === 'global' || nextKind === 'document' || nextKind === 'sensitive'
              ? 'sensitive'
              : 'other',
          );
        }
      }
    }
  };

  const inspectObjectAssignmentPattern = (
    pattern: ts.ObjectLiteralExpression,
    sourceKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
  ): void => {
    for (const prop of pattern.properties) {
      if (ts.isSpreadAssignment(prop)) {
        if (sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'rest destructuring assignment on global/document/DOM is forbidden',
            prop,
          );
        }
        continue;
      }
      let keyName: string | null = null;
      if (ts.isShorthandPropertyAssignment(prop)) {
        keyName = prop.name.text;
      } else if (ts.isPropertyAssignment(prop)) {
        if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
          keyName = prop.name.text;
        } else if (ts.isComputedPropertyName(prop.name)) {
          if (ts.isTemplateExpression(prop.name.expression)) {
            push(
              'script-dynamic-global-access',
              'interpolated template literal computed key is forbidden',
              prop,
            );
            continue;
          }
          keyName = extractStaticString(prop.name.expression, staticStrings);
          if (keyName === null && sourceKind !== 'other') {
            push(
              'script-dynamic-global-access',
              'computed destructuring assignment key on global/document/DOM is forbidden',
              prop,
            );
            continue;
          }
        }
      }
      const nextKind = nextDestructureSourceKind(sourceKind, keyName);
      if (keyName !== null) {
        const memberReason = reasonForMemberName(keyName);
        if (memberReason !== null) {
          push(memberReason, `forbidden property assignment "${keyName}"`, prop);
        } else if (sourceKind === 'document' && FORBIDDEN_DOCUMENT_PROPERTIES.has(keyName)) {
          push(
            keyName === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
            `forbidden document.${keyName}`,
            prop,
          );
        } else if (
          (sourceKind === 'global' || sourceKind === 'sensitive') &&
          FORBIDDEN_GLOBAL_PROPERTIES.has(keyName)
        ) {
          push(reasonForForbiddenGlobalProperty(keyName), `forbidden global.${keyName}`, prop);
        } else if (sourceKind !== 'other') {
          const lowerKey = keyName.toLowerCase();
          if (
            WRITE_DOM_METHODS.has(keyName) ||
            lowerKey.startsWith('on') ||
            FORBIDDEN_SET_ATTRIBUTES.has(lowerKey)
          ) {
            push('script-forbidden-dom', `forbidden property assignment "${keyName}"`, prop);
          } else if ((lowerKey === 'href' || lowerKey === 'src') && ts.isPropertyAssignment(prop)) {
            const val = extractStaticString(prop.initializer, staticStrings);
            if (val !== null && isDangerousSchemeUri(val)) {
              push(
                'script-forbidden-dom',
                `dangerous URI scheme assigned to ".${keyName}" is forbidden`,
                prop,
              );
            }
          }
        }
      }
      if (ts.isPropertyAssignment(prop)) {
        inspectNestedAssignmentTarget(prop.initializer, nextKind);
      }
    }
  };

  const inspectNestedBindingName = (
    name: ts.BindingName,
    nextKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
  ): void => {
    if (ts.isObjectBindingPattern(name)) {
      inspectObjectBindingPattern(name, nextKind);
    } else if (ts.isArrayBindingPattern(name)) {
      for (const elem of name.elements) {
        if (ts.isBindingElement(elem)) {
          inspectNestedBindingName(
            elem.name,
            nextKind === 'global' || nextKind === 'document' || nextKind === 'sensitive'
              ? 'sensitive'
              : 'other',
          );
        }
      }
    }
  };

  const inspectObjectBindingPattern = (
    pattern: ts.ObjectBindingPattern,
    sourceKind: 'global' | 'document' | 'sensitive' | 'dom' | 'other',
  ): void => {
    for (const element of pattern.elements) {
      if (element.dotDotDotToken !== undefined) {
        if (sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'rest destructuring on global/document/DOM is forbidden',
            element,
          );
        }
        continue;
      }
      let keyName: string | null = null;
      if (element.propertyName === undefined) {
        if (ts.isIdentifier(element.name)) {
          keyName = element.name.text;
        }
      } else if (
        ts.isIdentifier(element.propertyName) ||
        ts.isStringLiteral(element.propertyName)
      ) {
        keyName = element.propertyName.text;
      } else if (ts.isComputedPropertyName(element.propertyName)) {
        if (ts.isTemplateExpression(element.propertyName.expression)) {
          push(
            'script-dynamic-global-access',
            'interpolated template literal computed key is forbidden',
            element,
          );
          continue;
        }
        keyName = extractStaticString(element.propertyName.expression, staticStrings);
        if (keyName === null && sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'computed destructuring key on global/document/DOM is forbidden',
            element,
          );
          continue;
        }
      }
      const nextKind = nextDestructureSourceKind(sourceKind, keyName);
      if (keyName !== null) {
        const memberReason = reasonForMemberName(keyName);
        if (memberReason !== null) {
          push(memberReason, `forbidden property access "${keyName}"`, element);
        } else if (sourceKind === 'document' && FORBIDDEN_DOCUMENT_PROPERTIES.has(keyName)) {
          push(
            keyName === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
            `forbidden document.${keyName}`,
            element,
          );
        } else if (
          (sourceKind === 'global' || sourceKind === 'sensitive') &&
          FORBIDDEN_GLOBAL_PROPERTIES.has(keyName)
        ) {
          push(reasonForForbiddenGlobalProperty(keyName), `forbidden global.${keyName}`, element);
        } else if (sourceKind !== 'other' && WRITE_DOM_METHODS.has(keyName)) {
          push('script-forbidden-dom', `forbidden "${keyName}" access`, element);
        }
      }
      inspectNestedBindingName(element.name, nextKind);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      push(
        'script-import-forbidden',
        'import statements are forbidden in custom block scripts',
        node,
      );
      return;
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      push('script-import-forbidden', 'export ... from is forbidden in custom block scripts', node);
      return;
    }
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      push('script-import-forbidden', 'import.meta is forbidden', node);
      return;
    }
    if (ts.isWithStatement(node)) {
      push('script-forbidden-api', 'with statement is forbidden', node);
    }

    if (ts.isComputedPropertyName(node) && ts.isTemplateExpression(node.expression)) {
      push(
        'script-dynamic-global-access',
        'interpolated template literal computed property key is forbidden',
        node,
      );
    }

    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const sourceKind = classifyTargetKind(node.initializer);
      if (ts.isObjectBindingPattern(node.name)) {
        inspectObjectBindingPattern(node.name, sourceKind);
      } else if (ts.isArrayBindingPattern(node.name)) {
        inspectNestedBindingName(node.name, sourceKind);
      }
    }

    if (ts.isParameter(node) && ts.isObjectBindingPattern(node.name)) {
      inspectObjectBindingPattern(node.name, 'other');
    }

    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const lhs = unwrapParens(node.left);
      if (ts.isObjectLiteralExpression(lhs)) {
        inspectObjectAssignmentPattern(lhs, classifyTargetKind(node.right));
      }
      if (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs)) {
        const targetProp = getMemberName(lhs, staticStrings);
        if (targetProp !== null) {
          const lowerProp = targetProp.toLowerCase();
          if (
            lowerProp.startsWith('on') ||
            targetProp === 'srcdoc' ||
            targetProp === 'innerHTML' ||
            targetProp === 'outerHTML'
          ) {
            push('script-forbidden-dom', `assigning ".${targetProp}" is forbidden`, lhs);
          } else if (lowerProp === 'href' || lowerProp === 'src') {
            const rhsVal = extractStaticString(node.right, staticStrings);
            if (rhsVal !== null && isDangerousSchemeUri(rhsVal)) {
              push(
                'script-forbidden-dom',
                `dangerous URI scheme assigned to ".${targetProp}" is forbidden`,
                node,
              );
            }
          }
        } else if (
          ts.isElementAccessExpression(lhs) &&
          classifyTargetKind(lhs.expression) !== 'other'
        ) {
          push(
            'script-forbidden-dom',
            'dynamic bracket assignment on global/document/DOM node is forbidden',
            lhs,
          );
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        push('script-import-forbidden', 'dynamic import() is forbidden', node);
      }
      if (
        ts.isElementAccessExpression(callee) &&
        extractStaticString(callee.argumentExpression, staticStrings) === null
      ) {
        push(
          'script-dynamic-global-access',
          'invoking dynamic bracket property access is forbidden',
          node,
        );
      }
      if (ts.isIdentifier(callee)) {
        if (dynamicMemberAliases.has(callee.text)) {
          push(
            'script-dynamic-global-access',
            `invoking dynamically accessed member "${callee.text}" is forbidden`,
            node,
          );
        }
        if (callee.text === 'require') {
          push('script-import-forbidden', 'require() is forbidden', node);
        } else if (callee.text === 'open') {
          push('script-forbidden-dom', 'open() is forbidden', node);
        } else if (callee.text === 'setTimeout' || callee.text === 'setInterval') {
          const firstArg = node.arguments[0];
          const unwrappedFirst = firstArg === undefined ? undefined : unwrapParens(firstArg);
          const isSafeCallback =
            unwrappedFirst !== undefined &&
            (ts.isArrowFunction(unwrappedFirst) ||
              ts.isFunctionExpression(unwrappedFirst) ||
              (ts.isIdentifier(unwrappedFirst) && knownFunctions.has(unwrappedFirst.text)));
          if (!isSafeCallback) {
            push('script-forbidden-eval', `${callee.text} requires a function callback`, node);
          }
        }
      }
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        const methodName = getMemberName(callee, staticStrings);
        const host = unwrapParens(callee.expression);
        if (methodName === 'setTimeout' || methodName === 'setInterval') {
          const firstArg = node.arguments[0];
          const unwrappedFirst = firstArg === undefined ? undefined : unwrapParens(firstArg);
          const isSafeCallback =
            unwrappedFirst !== undefined &&
            (ts.isArrowFunction(unwrappedFirst) ||
              ts.isFunctionExpression(unwrappedFirst) ||
              (ts.isIdentifier(unwrappedFirst) && knownFunctions.has(unwrappedFirst.text)));
          if (!isSafeCallback) {
            push('script-forbidden-eval', `${methodName} requires a function callback`, node);
          }
        }
        if (ts.isIdentifier(host) && host.text === 'Object' && methodName !== null) {
          if (FORBIDDEN_OBJECT_REFLECTION_METHODS.has(methodName)) {
            push('script-dynamic-global-access', `Object.${methodName}() is forbidden`, node);
          } else if (
            OBJECT_ENUMERATION_METHODS.has(methodName) &&
            node.arguments.some((arg) =>
              isSensitiveHostExpression(
                arg,
                globalAliases,
                documentAliases,
                sensitiveAliases,
                staticStrings,
                eventParamScopes,
              ),
            )
          ) {
            push(
              'script-dynamic-global-access',
              `Object.${methodName}() on sensitive/global object is forbidden`,
              node,
            );
          } else if (methodName === 'assign') {
            const targetArg = node.arguments[0];
            const targetKind = targetArg === undefined ? 'other' : classifyTargetKind(targetArg);
            for (const sourceArg of node.arguments.slice(1)) {
              const unwrappedSource = unwrapParens(sourceArg);
              if (ts.isObjectLiteralExpression(unwrappedSource)) {
                inspectObjectAssignmentPattern(unwrappedSource, targetKind);
              } else if (targetKind !== 'other') {
                push(
                  targetKind === 'dom' ? 'script-forbidden-dom' : 'script-dynamic-global-access',
                  'Object.assign with non-literal source on global/document/DOM object is forbidden',
                  sourceArg,
                );
              }
            }
          }
        }
        if (
          methodName !== null &&
          FUNCTION_WRAP_METHODS.has(methodName) &&
          (ts.isPropertyAccessExpression(host) || ts.isElementAccessExpression(host))
        ) {
          const innerMethod = getMemberName(host, staticStrings);
          if (innerMethod !== null && SENSITIVE_DOM_METHODS.has(innerMethod)) {
            push('script-forbidden-dom', `${innerMethod}.${methodName}() is forbidden`, node);
          }
        }
        if (methodName === 'createElement' || methodName === 'createElementNS') {
          const tagArg = methodName === 'createElementNS' ? node.arguments[1] : node.arguments[0];
          const tag = tagArg === undefined ? null : extractStaticString(tagArg, staticStrings);
          if (tag === null) {
            push('script-forbidden-dom', `${methodName} requires a static safe tag name`, node);
          } else {
            const normalizedTag = tag.trim().toLowerCase();
            if (FORBIDDEN_HTML_TAGS.has(normalizedTag)) {
              push('script-forbidden-dom', `creating <${normalizedTag}> is forbidden`, node);
            }
          }
        } else if (methodName === 'setAttribute' || methodName === 'setAttributeNS') {
          const attrArg = methodName === 'setAttributeNS' ? node.arguments[1] : node.arguments[0];
          const valArg = methodName === 'setAttributeNS' ? node.arguments[2] : node.arguments[1];
          const attrName =
            attrArg === undefined ? null : extractStaticString(attrArg, staticStrings);
          if (attrName === null) {
            push('script-forbidden-dom', `${methodName} requires a static attribute name`, node);
          } else {
            const lowerAttr = attrName.trim().toLowerCase();
            if (lowerAttr.startsWith('on') || FORBIDDEN_SET_ATTRIBUTES.has(lowerAttr)) {
              push('script-forbidden-dom', `setting attribute "${lowerAttr}" is forbidden`, node);
            }
          }
          if (valArg !== undefined) {
            const attrValue = extractStaticString(valArg, staticStrings);
            if (attrValue !== null && isDangerousSchemeUri(attrValue)) {
              push(
                'script-forbidden-dom',
                'dangerous URI scheme in setAttribute is forbidden',
                node,
              );
            }
          }
        }
      }
    }

    if (ts.isNewExpression(node)) {
      const target = unwrapParens(node.expression);
      if (
        ts.isElementAccessExpression(target) &&
        extractStaticString(target.argumentExpression, staticStrings) === null
      ) {
        push(
          'script-dynamic-global-access',
          'constructing dynamic bracket property access is forbidden',
          node,
        );
      }
      if (ts.isIdentifier(target) && dynamicMemberAliases.has(target.text)) {
        push(
          'script-dynamic-global-access',
          `constructing dynamically accessed member "${target.text}" is forbidden`,
          node,
        );
      }
      if (
        ts.isIdentifier(target) &&
        (EVAL_IDENTIFIERS.has(target.text) || FORBIDDEN_RUNTIME_APIS.has(target.text))
      ) {
        push('script-forbidden-api', `new ${target.text}() is forbidden`, node);
      }
    }

    if (ts.isPropertyAccessExpression(node)) {
      const prop = node.name.text;
      const memberReason = reasonForMemberName(prop);
      const receiverKind = classifyTargetKind(node.expression);
      const isDirectTimerCall =
        (prop === 'setTimeout' || prop === 'setInterval') && isDirectCallCallee(node);
      if (memberReason !== null) {
        push(memberReason, `forbidden property access ".${prop}"`, node);
      } else if (
        receiverKind === 'global' &&
        FORBIDDEN_GLOBAL_PROPERTIES.has(prop) &&
        !isDirectTimerCall
      ) {
        push(reasonForForbiddenGlobalProperty(prop), `forbidden global.${prop}`, node);
      } else if (receiverKind === 'document' && FORBIDDEN_DOCUMENT_PROPERTIES.has(prop)) {
        push(
          prop === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
          `forbidden document.${prop}`,
          node,
        );
      } else if (
        WRITE_DOM_METHODS.has(prop) &&
        (receiverKind === 'document' ||
          receiverKind === 'global' ||
          receiverKind === 'sensitive' ||
          receiverKind === 'dom')
      ) {
        push('script-forbidden-dom', `forbidden ".${prop}" access on DOM/global receiver`, node);
      }
    }

    if (ts.isElementAccessExpression(node)) {
      if (ts.isTemplateExpression(node.argumentExpression)) {
        push(
          'script-dynamic-global-access',
          'interpolated template literal bracket access is forbidden',
          node,
        );
      }
      const staticKey = extractStaticString(node.argumentExpression, staticStrings);
      const receiverKind = classifyTargetKind(node.expression);
      const isGlobalOrDoc =
        receiverKind === 'global' || receiverKind === 'document' || receiverKind === 'sensitive';
      const isDomTarget =
        receiverKind === 'dom' ||
        isDomMethodExpression(node.expression, domAliases, staticStrings, eventParamScopes);
      if (staticKey === null) {
        if (isGlobalOrDoc || isDomTarget) {
          push(
            'script-dynamic-global-access',
            'dynamic bracket access on global/document/DOM object is forbidden',
            node,
          );
        } else if (isFunctionValueExpr(node.expression)) {
          push(
            'script-dynamic-global-access',
            'dynamic bracket access on function value is forbidden',
            node,
          );
        } else {
          const base = unwrapParens(node.expression);
          if (
            ts.isIdentifier(base) &&
            (STORAGE_IDENTIFIERS.has(base.text) ||
              base.text === 'Object' ||
              base.text === 'Function')
          ) {
            push(
              STORAGE_IDENTIFIERS.has(base.text)
                ? 'script-forbidden-storage'
                : 'script-dynamic-global-access',
              `dynamic access on ${base.text} is forbidden`,
              node,
            );
          }
        }
      } else {
        const memberReason = reasonForMemberName(staticKey);
        const isDirectTimerCall =
          (staticKey === 'setTimeout' || staticKey === 'setInterval') && isDirectCallCallee(node);
        if (memberReason !== null) {
          push(memberReason, `forbidden bracket access ["${staticKey}"]`, node);
        } else if (
          receiverKind === 'global' &&
          FORBIDDEN_GLOBAL_PROPERTIES.has(staticKey) &&
          !isDirectTimerCall
        ) {
          push(
            reasonForForbiddenGlobalProperty(staticKey),
            `forbidden global["${staticKey}"]`,
            node,
          );
        } else if (receiverKind === 'document' && FORBIDDEN_DOCUMENT_PROPERTIES.has(staticKey)) {
          push(
            staticKey === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
            `forbidden document["${staticKey}"]`,
            node,
          );
        } else if (WRITE_DOM_METHODS.has(staticKey) && (isGlobalOrDoc || receiverKind === 'dom')) {
          push(
            'script-forbidden-dom',
            `forbidden bracket access ["${staticKey}"] on DOM/global receiver`,
            node,
          );
        }
      }
    }

    if (ts.isIdentifier(node) && !isIdentifierDeclarationName(node)) {
      const name = node.text;
      if (NETWORK_IDENTIFIERS.has(name)) {
        push('script-forbidden-network', `network API "${name}" is forbidden`, node);
      } else if (EVAL_IDENTIFIERS.has(name)) {
        push('script-forbidden-eval', `dynamic code API "${name}" is forbidden`, node);
      } else if ((name === 'setTimeout' || name === 'setInterval') && !isDirectCallCallee(node)) {
        push('script-forbidden-eval', `aliasing "${name}" directly is forbidden`, node);
      } else if (STORAGE_IDENTIFIERS.has(name)) {
        push('script-forbidden-storage', `storage API "${name}" is forbidden`, node);
      } else if (FORBIDDEN_RUNTIME_APIS.has(name)) {
        push('script-forbidden-api', `runtime API "${name}" is forbidden`, node);
      } else if (name === 'location' || name === 'history' || name === 'navigator') {
        push('script-forbidden-dom', `access to global ${name} is forbidden`, node);
      } else if (GLOBAL_OBJECT_IDENTIFIERS.has(name) || name === 'document') {
        const parent = node.parent;
        const usedAsMemberHost =
          parent !== undefined &&
          ((ts.isPropertyAccessExpression(parent) && parent.expression === node) ||
            (ts.isElementAccessExpression(parent) && parent.expression === node));
        const usedAsDestructureSource =
          parent !== undefined &&
          ts.isVariableDeclaration(parent) &&
          parent.initializer === node &&
          ts.isObjectBindingPattern(parent.name);
        if (!usedAsMemberHost && !usedAsDestructureSource) {
          push(
            'script-dynamic-global-access',
            `aliasing or passing "${name}" directly is forbidden`,
            node,
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(sourceFile, visit);

  if (violations.length > 0) {
    return { ok: false, violations };
  }

  return {
    ok: true,
    source,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
