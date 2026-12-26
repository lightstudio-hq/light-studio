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
  'write',
  'writeln',
  'execCommand',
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
]);

const FORBIDDEN_GLOBAL_PROPERTIES = new Set([
  ...NETWORK_IDENTIFIERS,
  ...EVAL_IDENTIFIERS,
  ...STORAGE_IDENTIFIERS,
  ...FORBIDDEN_RUNTIME_APIS,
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
]);

const FORBIDDEN_SET_ATTRIBUTES = new Set(['srcdoc', 'formaction', 'action']);

const PROTOTYPE_ESCAPE_PROPERTIES = new Set(['constructor', '__proto__']);

function extractStaticString(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isParenthesizedExpression(node)) {
    return extractStaticString(node.expression);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = extractStaticString(node.left);
    const right = extractStaticString(node.right);
    if (left !== null && right !== null) {
      return left + right;
    }
  }
  return null;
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
): boolean {
  const unwrapped = unwrapParens(node);
  if (ts.isIdentifier(unwrapped) && globalAliases.has(unwrapped.text)) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    const name = unwrapped.name.text;
    if (
      (name === 'self' || name === 'top' || name === 'parent' || name === 'frames') &&
      isGlobalRootIdentifier(unwrapped.expression, globalAliases)
    ) {
      return true;
    }
    if (name === 'defaultView' && isDocumentLikeExpression(unwrapped.expression)) {
      return true;
    }
  }
  if (ts.isElementAccessExpression(unwrapped)) {
    const key = extractStaticString(unwrapped.argumentExpression);
    if (
      (key === 'self' || key === 'top' || key === 'parent' || key === 'frames') &&
      isGlobalRootIdentifier(unwrapped.expression, globalAliases)
    ) {
      return true;
    }
    if (key === 'defaultView' && isDocumentLikeExpression(unwrapped.expression)) {
      return true;
    }
  }
  return false;
}

function isDocumentLikeExpression(
  node: ts.Expression,
  documentAliases?: ReadonlySet<string>,
): boolean {
  const unwrapped = unwrapParens(node);
  if (
    ts.isIdentifier(unwrapped) &&
    (unwrapped.text === 'document' || (documentAliases?.has(unwrapped.text) ?? false))
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    return unwrapped.name.text === 'ownerDocument' || unwrapped.name.text === 'document';
  }
  if (ts.isElementAccessExpression(unwrapped)) {
    const key = extractStaticString(unwrapped.argumentExpression);
    return key === 'ownerDocument' || key === 'document';
  }
  return false;
}

function isSensitiveHostExpression(
  node: ts.Expression,
  globalAliases: ReadonlySet<string>,
  documentAliases: ReadonlySet<string>,
  sensitiveAliases: ReadonlySet<string>,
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
    isGlobalRootIdentifier(unwrapped, globalAliases) ||
    isDocumentLikeExpression(unwrapped, documentAliases)
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(unwrapped)) {
    return (
      SENSITIVE_HOST_IDENTIFIERS.has(unwrapped.name.text) || unwrapped.name.text === 'defaultView'
    );
  }
  if (ts.isElementAccessExpression(unwrapped)) {
    const key = extractStaticString(unwrapped.argumentExpression);
    return key !== null && (SENSITIVE_HOST_IDENTIFIERS.has(key) || key === 'defaultView');
  }
  return false;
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

  const globalAliases = new Set<string>(GLOBAL_OBJECT_IDENTIFIERS);
  const documentAliases = new Set<string>(['document']);
  const sensitiveAliases = new Set<string>(SENSITIVE_HOST_IDENTIFIERS);

  const classifyAliasExpr = (expr: ts.Expression): 'global' | 'document' | 'sensitive' | null => {
    const unwrapped = unwrapParens(expr);
    if (isGlobalRootIdentifier(unwrapped, globalAliases)) return 'global';
    if (isDocumentLikeExpression(unwrapped, documentAliases)) return 'document';
    if (ts.isIdentifier(unwrapped) && sensitiveAliases.has(unwrapped.text)) {
      return 'sensitive';
    }
    if (
      ts.isPropertyAccessExpression(unwrapped) &&
      SENSITIVE_HOST_IDENTIFIERS.has(unwrapped.name.text)
    ) {
      return 'sensitive';
    }
    if (ts.isElementAccessExpression(unwrapped)) {
      const k = extractStaticString(unwrapped.argumentExpression);
      if (k !== null && SENSITIVE_HOST_IDENTIFIERS.has(k)) {
        return 'sensitive';
      }
    }
    return null;
  };

  // 预扫描固定点：收集变量声明与赋值语句生成的 global/document/sensitive 别名。
  let aliasChanged = true;
  let passes = 0;
  while (aliasChanged && passes < 6) {
    aliasChanged = false;
    passes += 1;
    const collectAliases = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const kind = classifyAliasExpr(node.initializer);
        if (kind === 'global' && !globalAliases.has(node.name.text)) {
          globalAliases.add(node.name.text);
          aliasChanged = true;
        } else if (kind === 'document' && !documentAliases.has(node.name.text)) {
          documentAliases.add(node.name.text);
          aliasChanged = true;
        } else if (kind === 'sensitive' && !sensitiveAliases.has(node.name.text)) {
          sensitiveAliases.add(node.name.text);
          aliasChanged = true;
        }
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isIdentifier(node.left)
      ) {
        const kind = classifyAliasExpr(node.right);
        if (kind === 'global' && !globalAliases.has(node.left.text)) {
          globalAliases.add(node.left.text);
          aliasChanged = true;
        } else if (kind === 'document' && !documentAliases.has(node.left.text)) {
          documentAliases.add(node.left.text);
          aliasChanged = true;
        } else if (kind === 'sensitive' && !sensitiveAliases.has(node.left.text)) {
          sensitiveAliases.add(node.left.text);
          aliasChanged = true;
        }
      }
      ts.forEachChild(node, collectAliases);
    };
    ts.forEachChild(sourceFile, collectAliases);
  }

  const inspectObjectAssignmentPattern = (
    pattern: ts.ObjectLiteralExpression,
    sourceKind: 'global' | 'document' | 'sensitive' | 'other',
  ): void => {
    for (const prop of pattern.properties) {
      if (ts.isSpreadAssignment(prop)) {
        if (sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'rest destructuring assignment on global/document is forbidden',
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
          keyName = extractStaticString(prop.name.expression);
          if (keyName === null && sourceKind !== 'other') {
            push(
              'script-dynamic-global-access',
              'computed destructuring assignment key on global/document is forbidden',
              prop,
            );
            continue;
          }
        }
      }
      if (keyName === null) {
        continue;
      }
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
        push(
          reasonForMemberName(keyName) ?? 'script-forbidden-dom',
          `forbidden global.${keyName}`,
          prop,
        );
      }
    }
  };

  const inspectObjectBindingPattern = (
    pattern: ts.ObjectBindingPattern,
    sourceKind: 'global' | 'document' | 'sensitive' | 'other',
  ): void => {
    for (const element of pattern.elements) {
      if (element.dotDotDotToken !== undefined) {
        if (sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'rest destructuring on global/document is forbidden',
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
        keyName = extractStaticString(element.propertyName.expression);
        if (keyName === null && sourceKind !== 'other') {
          push(
            'script-dynamic-global-access',
            'computed destructuring key on global/document is forbidden',
            element,
          );
          continue;
        }
      }
      if (keyName === null) {
        continue;
      }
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
        push(
          reasonForMemberName(keyName) ?? 'script-forbidden-dom',
          `forbidden global.${keyName}`,
          element,
        );
      }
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
      const init = unwrapParens(node.initializer);
      const sourceKind = isGlobalRootIdentifier(init, globalAliases)
        ? 'global'
        : isDocumentLikeExpression(init, documentAliases)
          ? 'document'
          : isSensitiveHostExpression(init, globalAliases, documentAliases, sensitiveAliases)
            ? 'sensitive'
            : 'other';
      if (ts.isObjectBindingPattern(node.name)) {
        inspectObjectBindingPattern(node.name, sourceKind);
      }
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isObjectLiteralExpression(node.left)) {
        const rhs = unwrapParens(node.right);
        const sourceKind = isGlobalRootIdentifier(rhs, globalAliases)
          ? 'global'
          : isDocumentLikeExpression(rhs, documentAliases)
            ? 'document'
            : isSensitiveHostExpression(rhs, globalAliases, documentAliases, sensitiveAliases)
              ? 'sensitive'
              : 'other';
        inspectObjectAssignmentPattern(node.left, sourceKind);
      }
      if (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left)) {
        const targetProp = ts.isPropertyAccessExpression(node.left)
          ? node.left.name.text
          : extractStaticString(node.left.argumentExpression);
        if (targetProp !== null) {
          const lowerProp = targetProp.toLowerCase();
          if (
            lowerProp.startsWith('on') ||
            targetProp === 'srcdoc' ||
            targetProp === 'innerHTML' ||
            targetProp === 'outerHTML'
          ) {
            push('script-forbidden-dom', `assigning ".${targetProp}" is forbidden`, node.left);
          } else if (lowerProp === 'href' || lowerProp === 'src') {
            const rhsVal = extractStaticString(node.right);
            if (rhsVal !== null && isDangerousSchemeUri(rhsVal)) {
              push(
                'script-forbidden-dom',
                `dangerous URI scheme assigned to ".${targetProp}" is forbidden`,
                node,
              );
            }
          }
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapParens(node.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        push('script-import-forbidden', 'dynamic import() is forbidden', node);
      }
      if (ts.isIdentifier(callee)) {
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
              (ts.isIdentifier(unwrappedFirst) && !EVAL_IDENTIFIERS.has(unwrappedFirst.text)));
          if (!isSafeCallback) {
            push('script-forbidden-eval', `${callee.text} requires a function callback`, node);
          }
        }
      }
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        const methodName = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : extractStaticString(callee.argumentExpression);
        const host = unwrapParens(callee.expression);
        if (ts.isIdentifier(host) && host.text === 'Object' && methodName !== null) {
          if (FORBIDDEN_OBJECT_REFLECTION_METHODS.has(methodName)) {
            push('script-dynamic-global-access', `Object.${methodName}() is forbidden`, node);
          } else if (
            OBJECT_ENUMERATION_METHODS.has(methodName) &&
            node.arguments.some((arg) =>
              isSensitiveHostExpression(arg, globalAliases, documentAliases, sensitiveAliases),
            )
          ) {
            push(
              'script-dynamic-global-access',
              `Object.${methodName}() on sensitive/global object is forbidden`,
              node,
            );
          }
        }
        if (
          methodName !== null &&
          FUNCTION_WRAP_METHODS.has(methodName) &&
          (ts.isPropertyAccessExpression(host) || ts.isElementAccessExpression(host))
        ) {
          const innerMethod = ts.isPropertyAccessExpression(host)
            ? host.name.text
            : extractStaticString(host.argumentExpression);
          if (innerMethod !== null && SENSITIVE_DOM_METHODS.has(innerMethod)) {
            push('script-forbidden-dom', `${innerMethod}.${methodName}() is forbidden`, node);
          }
        }
        if (methodName === 'createElement' || methodName === 'createElementNS') {
          const tagArg = methodName === 'createElementNS' ? node.arguments[1] : node.arguments[0];
          const tag = tagArg === undefined ? null : extractStaticString(tagArg);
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
          const attrName = attrArg === undefined ? null : extractStaticString(attrArg);
          if (attrName === null) {
            push('script-forbidden-dom', `${methodName} requires a static attribute name`, node);
          } else {
            const lowerAttr = attrName.trim().toLowerCase();
            if (lowerAttr.startsWith('on') || FORBIDDEN_SET_ATTRIBUTES.has(lowerAttr)) {
              push('script-forbidden-dom', `setting attribute "${lowerAttr}" is forbidden`, node);
            }
          }
          if (valArg !== undefined) {
            const attrValue = extractStaticString(valArg);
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
        ts.isIdentifier(target) &&
        (EVAL_IDENTIFIERS.has(target.text) || FORBIDDEN_RUNTIME_APIS.has(target.text))
      ) {
        push('script-forbidden-api', `new ${target.text}() is forbidden`, node);
      }
    }

    if (ts.isPropertyAccessExpression(node)) {
      const prop = node.name.text;
      const memberReason = reasonForMemberName(prop);
      if (memberReason !== null) {
        push(memberReason, `forbidden property access ".${prop}"`, node);
      } else if (
        isGlobalRootIdentifier(node.expression, globalAliases) &&
        FORBIDDEN_GLOBAL_PROPERTIES.has(prop)
      ) {
        push(reasonForMemberName(prop) ?? 'script-forbidden-dom', `forbidden global.${prop}`, node);
      } else if (
        isDocumentLikeExpression(node.expression, documentAliases) &&
        (FORBIDDEN_DOCUMENT_PROPERTIES.has(prop) || prop === 'defaultView')
      ) {
        push(
          prop === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
          `forbidden document.${prop}`,
          node,
        );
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
      const staticKey = extractStaticString(node.argumentExpression);
      const isGlobalOrDoc =
        isGlobalRootIdentifier(node.expression, globalAliases) ||
        isDocumentLikeExpression(node.expression, documentAliases) ||
        isSensitiveHostExpression(
          node.expression,
          globalAliases,
          documentAliases,
          sensitiveAliases,
        );
      if (staticKey === null) {
        if (isGlobalOrDoc) {
          push(
            'script-dynamic-global-access',
            'dynamic bracket access on global/document object is forbidden',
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
        if (memberReason !== null) {
          push(memberReason, `forbidden bracket access ["${staticKey}"]`, node);
        } else if (
          isGlobalRootIdentifier(node.expression, globalAliases) &&
          FORBIDDEN_GLOBAL_PROPERTIES.has(staticKey)
        ) {
          push(
            reasonForMemberName(staticKey) ?? 'script-forbidden-dom',
            `forbidden global["${staticKey}"]`,
            node,
          );
        } else if (
          isDocumentLikeExpression(node.expression, documentAliases) &&
          (FORBIDDEN_DOCUMENT_PROPERTIES.has(staticKey) || staticKey === 'defaultView')
        ) {
          push(
            staticKey === 'cookie' ? 'script-forbidden-storage' : 'script-forbidden-dom',
            `forbidden document["${staticKey}"]`,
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
