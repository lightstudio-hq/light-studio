import valueParser from 'postcss-value-parser';

export interface ValueRewriteResult {
  readonly value: string;
  readonly missingId?: string;
}

/**
 * 按 CSS Syntax Level 3 §4.3.7 解码反斜杠转义（仅用于安全检测，不改写输出 CSS）。
 */
export function decodeCssEscapes(input: string): string {
  if (!input.includes('\\')) return input;
  return input.replace(
    /\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|\\(?:\r\n|[\r\n\f])|\\(.)/gu,
    (_match, hex?: string, literal?: string) => {
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        if (
          codePoint === 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return '\uFFFD';
        }
        return String.fromCodePoint(codePoint);
      }
      return literal ?? '';
    },
  );
}

/**
 * 还原 `@规则名` 中的 CSS 转义（例如 `@font-f\61 ce` 在 PostCSS AST 中被拆成
 * `name = "font-f"`、`raws.afterName = ""`、`params = "\\61 ce"`）。
 */
export function decodedAtRuleName(atRule: {
  readonly name: string;
  readonly params: string;
  readonly raws?: { readonly afterName?: string };
}): string {
  const afterName = atRule.raws?.afterName ?? '';
  if (afterName === '' && atRule.params.startsWith('\\')) {
    const decoded = decodeCssEscapes(`${atRule.name}${atRule.params}`);
    const match = /^[a-z0-9_-]+/iu.exec(decoded);
    if (match !== null) return match[0].toLowerCase();
  }
  return decodeCssEscapes(atRule.name).toLowerCase();
}

export function namespacedProperty(property: string, instanceId: string): string {
  return property.startsWith('--') ? `--${instanceId}-${property.slice(2)}` : property;
}

export function rewriteCssValue(
  value: string,
  instanceId: string,
  idMap: ReadonlyMap<string, string>,
): ValueRewriteResult {
  const parsed = valueParser(value);
  let missingId: string | undefined;

  parsed.walk((node) => {
    if (node.type !== 'function') return undefined;

    if (node.value.toLowerCase() === 'var') {
      const property = node.nodes.find((child) => child.type === 'word');
      if (property?.type === 'word' && property.value.startsWith('--')) {
        property.value = namespacedProperty(property.value, instanceId);
      }
      return undefined;
    }

    if (node.value.toLowerCase() !== 'url') return undefined;
    const fragment = node.nodes.find((child) => child.type === 'word' || child.type === 'string');
    if (fragment === undefined) return undefined;
    const original = fragment.value.trim();
    if (!original.startsWith('#')) return undefined;
    const replacement = idMap.get(original.slice(1));
    if (replacement === undefined) {
      missingId = original.slice(1);
      return false;
    }
    fragment.value = `#${replacement}`;
    return undefined;
  });

  return missingId === undefined
    ? { value: valueParser.stringify(parsed.nodes) }
    : { value: valueParser.stringify(parsed.nodes), missingId };
}

export function rewriteInlineStyle(
  style: string,
  instanceId: string,
  idMap: ReadonlyMap<string, string>,
): ValueRewriteResult {
  const declarationList = valueParser(style);
  let missingId: string | undefined;

  declarationList.walk((node) => {
    if (node.type !== 'function') return undefined;
    if (node.value.toLowerCase() === 'var') {
      const property = node.nodes.find((child) => child.type === 'word');
      if (property?.type === 'word' && property.value.startsWith('--')) {
        property.value = namespacedProperty(property.value, instanceId);
      }
      return undefined;
    }
    if (node.value.toLowerCase() !== 'url') return undefined;
    const fragment = node.nodes.find((child) => child.type === 'word' || child.type === 'string');
    if (fragment === undefined || !fragment.value.trim().startsWith('#')) return undefined;
    const original = fragment.value.trim().slice(1);
    const replacement = idMap.get(original);
    if (replacement === undefined) {
      missingId = original;
      return false;
    }
    fragment.value = `#${replacement}`;
    return undefined;
  });

  return missingId === undefined
    ? { value: valueParser.stringify(declarationList.nodes) }
    : { value: valueParser.stringify(declarationList.nodes), missingId };
}
