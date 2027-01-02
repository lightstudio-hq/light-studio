import postcss, { type AtRule, type Declaration, type Root, type Rule } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import valueParser from 'postcss-value-parser';

import type { Result } from './types.js';
import {
  adaptationFailure,
  isValidInstanceId,
  type AdaptationContext,
} from './adaptation-utils.js';
import {
  decodeCssEscapes,
  decodedAtRuleName,
  namespacedProperty,
  rewriteCssValue,
} from './css-values.js';

export interface ScopeCssOptions extends AdaptationContext {
  readonly instanceId: string;
  readonly idMap?: ReadonlyMap<string, string>;
}

export interface ScopedCss {
  readonly css: string;
  readonly scopeSelector: string;
  readonly referencedIds: readonly string[];
}

export type ScopeCssDiagnosticReason =
  | 'css-parse'
  | 'at-rule-import'
  | 'at-rule-font-face'
  | 'at-rule-unsupported'
  | 'position-fixed'
  | 'selector-global'
  | 'selector-parse'
  | 'namespace-collision'
  | 'html-reference';

export interface ScopeCssDiagnostic {
  readonly reason: ScopeCssDiagnosticReason;
  readonly detail: string;
  readonly line: number;
  readonly column: number;
}

export interface InspectCssScopeOptions {
  readonly instanceId?: string;
  readonly idMap?: ReadonlyMap<string, string>;
  readonly allowFontFace?: boolean;
}

export type ScopeCssInspectionResult =
  | {
      readonly ok: true;
      readonly scoped: ScopedCss;
      readonly diagnostics: readonly [];
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly ScopeCssDiagnostic[];
    };

const SUPPORTED_AT_RULES = new Set([
  'media',
  'supports',
  'container',
  'layer',
  'keyframes',
  '-webkit-keyframes',
  'property',
  'font-face',
]);

const makeScopeSelector = (instanceId: string): string =>
  `:where([data-psb-instance="${instanceId}"])`;
const makeRootSelector = (instanceId: string): string => `:where([data-psb-root="${instanceId}"])`;

function pseudoNode(selector: string): selectorParser.Node {
  const node = selectorParser().astSync(selector).first.nodes[0];
  if (node === undefined) throw new Error('invalid generated selector node');
  return node.clone();
}

function parseSelector(selector: string): selectorParser.Root {
  return selectorParser().astSync(selector);
}

function rootToken(node: selectorParser.Node): boolean {
  return (
    (node.type === 'tag' && /^(?:html|body)$/iu.test(node.value)) ||
    (node.type === 'pseudo' && node.value.toLowerCase() === ':root')
  );
}

const SELECTOR_LIST_PSEUDOS = new Set([
  ':is',
  ':where',
  ':not',
  ':has',
  ':matches',
  ':-webkit-any',
  ':-moz-any',
]);

function rewriteSelectorTree(selector: selectorParser.Selector, instanceId: string): boolean {
  for (const node of [...selector.nodes]) {
    if (node.type === 'pseudo' && SELECTOR_LIST_PSEUDOS.has(node.value.toLowerCase())) {
      for (const nested of node.nodes ?? []) {
        if (!rewriteSelectorTree(nested, instanceId)) return false;
      }
    }
  }

  const rootNodes = selector.nodes.filter(rootToken);
  if (rootNodes.length > 1) return false;

  for (const node of rootNodes) node.replaceWith(pseudoNode(makeRootSelector(instanceId)));

  let compound: selectorParser.Node[] = [];
  const compounds: selectorParser.Node[][] = [];
  for (const node of selector.nodes) {
    if (node.type === 'combinator') {
      if (compound.length > 0) compounds.push(compound);
      compound = [];
    } else {
      compound.push(node);
    }
  }
  if (compound.length > 0) compounds.push(compound);

  for (const nodes of compounds) {
    if (
      nodes.some(
        (node) =>
          rootToken(node) ||
          (node.type === 'pseudo' &&
            node.value === ':where' &&
            node.toString().includes('data-psb-root')),
      )
    )
      continue;
    const meaningful = nodes.filter((node) => node.type !== 'comment');
    const typeSelector = meaningful.find(
      (node) => node.type === 'tag' || node.type === 'universal',
    );
    const pseudoElement = meaningful.find(
      (node) =>
        node.type === 'pseudo' &&
        /^::|^:(?:before|after|first-line|first-letter)$/iu.test(node.value),
    );
    const scope = pseudoNode(makeScopeSelector(instanceId));
    if (typeSelector?.parent !== undefined) {
      typeSelector.parent.insertAfter(typeSelector, scope);
    } else if (pseudoElement?.parent !== undefined) {
      pseudoElement.parent.insertBefore(pseudoElement, scope);
    } else {
      const last = meaningful.at(-1);
      if (last?.parent !== undefined) last.parent.insertAfter(last, scope);
    }
  }
  return true;
}

const ARIA_IDREF_ATTRIBUTES = new Set([
  'aria-activedescendant',
  'aria-controls',
  'aria-describedby',
  'aria-details',
  'aria-errormessage',
  'aria-flowto',
  'aria-labelledby',
  'aria-owns',
]);

const IDREF_LIST_ATTRIBUTES = new Set([...ARIA_IDREF_ATTRIBUTES, 'headers']);

const SINGLE_IDREF_ATTRIBUTES = new Set(['id', 'for', 'list']);

function rewriteAttributeSelector(
  attribute: selectorParser.Attribute,
  ids: ReadonlyMap<string, string>,
  referencedIds: Set<string>,
): boolean {
  const property = decodeCssEscapes(String(attribute.attribute)).toLowerCase();
  if (property === 'data-psb-instance' || property === 'data-psb-root') return false;
  if (attribute.value === undefined || attribute.operator === undefined) return true;

  const isHrefAttr = property === 'href' || property === 'xlink:href';
  if (isHrefAttr && !attribute.value.startsWith('#')) {
    return true;
  }

  const isListIdRef = IDREF_LIST_ATTRIBUTES.has(property);
  const isSingleIdRef = SINGLE_IDREF_ATTRIBUTES.has(property) || isHrefAttr;
  if (!isListIdRef && !isSingleIdRef) {
    return true;
  }

  const values = isListIdRef ? attribute.value.trim().split(/\s+/u) : [attribute.value];
  const rewritten: string[] = [];
  for (const value of values) {
    const fragment = value.startsWith('#');
    const original = fragment ? value.slice(1) : value;
    if (original === '') {
      rewritten.push(value);
      continue;
    }
    referencedIds.add(original);
    const replacement = ids.get(original);
    if (replacement === undefined) return false;
    rewritten.push(fragment ? `#${replacement}` : replacement);
  }
  attribute.setValue(rewritten.join(isListIdRef ? ' ' : ''), { quoteMark: '"' });
  return true;
}

function isKeyframeChild(rule: Rule): boolean {
  let parent = rule.parent;
  while (parent !== undefined && parent.type !== 'root') {
    if (parent.type === 'atrule' && /^(?:-webkit-)?keyframes$/iu.test(parent.name)) return true;
    parent = parent.parent;
  }
  return false;
}

function firstFamily(value: string): string | undefined {
  const first = value.split(',')[0]?.trim();
  if (first === undefined || first === '') return undefined;
  return first.replace(
    /^(?:"([\s\S]*)"|'([\s\S]*)')$/u,
    (_match, doubleQuoted: string, singleQuoted: string) => doubleQuoted ?? singleQuoted,
  );
}

function rewriteFamilyList(value: string, families: ReadonlyMap<string, string>): string {
  return value
    .split(',')
    .map((part) => {
      const trimmed = part.trim();
      const family = firstFamily(trimmed);
      const replacement = family === undefined ? undefined : families.get(family);
      if (replacement === undefined) return part;
      if (trimmed.startsWith('"')) return part.replace(trimmed, `"${replacement}"`);
      if (trimmed.startsWith("'")) return part.replace(trimmed, `'${replacement}'`);
      return part.replace(trimmed, replacement);
    })
    .join(',');
}

function rewriteLayerParams(params: string, instanceId: string): string {
  const parsed = valueParser(params);
  parsed.walk((node) => {
    if (node.type === 'word')
      node.value = node.value
        .split('.')
        .map((part) => `${instanceId}-${part}`)
        .join('.');
  });
  return valueParser.stringify(parsed.nodes);
}

function firstName(value: string): string | undefined {
  return valueParser(value).nodes.find((node) => node.type === 'word' || node.type === 'string')
    ?.value;
}

function rootFontSizeConflict(root: Root): boolean {
  let hasRem = false;
  root.walkDecls((declaration) => {
    if (/(?:^|[\s(])(?:\d+(?:\.\d+)?|\.\d+)rem\b/iu.test(declaration.value)) hasRem = true;
  });
  if (!hasRem) return false;

  let changesRoot = false;
  root.walkRules((rule) => {
    if (isKeyframeChild(rule)) return;
    let targetsRoot = false;
    try {
      parseSelector(rule.selector).each((selector) => {
        if (selector.nodes.some(rootToken)) targetsRoot = true;
      });
    } catch {
      return;
    }
    if (!targetsRoot) return;
    rule.walkDecls('font-size', (declaration) => {
      if (declaration.value.trim().toLowerCase() !== '16px') changesRoot = true;
    });
  });
  return changesRoot;
}

interface RootStyleDeclaration {
  readonly declaration: Declaration;
  readonly rule: Rule;
  readonly rootKinds: ReadonlySet<'html' | 'body' | 'root'>;
  readonly hasComplexRoot: boolean;
  readonly bodyOnly: boolean;
  readonly context: string;
}

function rootSelectorInfo(
  rule: Rule,
): Omit<RootStyleDeclaration, 'declaration' | 'rule' | 'context'> {
  const rootKinds = new Set<'html' | 'body' | 'root'>();
  let hasComplexRoot = false;
  let bodyOnly = true;
  const selectors: selectorParser.Selector[] = [];
  parseSelector(rule.selector).each((selector) => {
    selectors.push(selector);
  });
  for (const selector of selectors) {
    const nodes = selector.nodes.filter((node) => node.type !== 'comment');
    const onlyNode = nodes.length === 1 ? nodes[0] : undefined;
    if (onlyNode?.type === 'tag' && /^(?:html|body)$/iu.test(onlyNode.value)) {
      const kind = onlyNode.value.toLowerCase() as 'html' | 'body';
      rootKinds.add(kind);
      bodyOnly &&= kind === 'body';
      continue;
    }
    if (onlyNode?.type === 'pseudo' && onlyNode.value.toLowerCase() === ':root') {
      rootKinds.add('root');
      bodyOnly = false;
      continue;
    }
    bodyOnly = false;
    selector.walk((node) => {
      if (node.type === 'tag' && /^(?:html|body)$/iu.test(node.value)) {
        rootKinds.add(node.value.toLowerCase() as 'html' | 'body');
        hasComplexRoot = true;
      }
      if (node.type === 'pseudo' && node.value.toLowerCase() === ':root') {
        rootKinds.add('root');
        hasComplexRoot = true;
      }
    });
  }
  return { rootKinds, hasComplexRoot, bodyOnly };
}

function atRuleContext(rule: Rule): string {
  const context: string[] = [];
  let parent = rule.parent;
  while (parent !== undefined && parent.type !== 'root') {
    if (parent.type === 'atrule')
      context.push(`${parent.name.toLowerCase()} ${parent.params.trim()}`);
    parent = parent.parent;
  }
  return context.reverse().join('\n');
}

function canResolveRootInherit(root: Root): boolean {
  const rootDeclarations: RootStyleDeclaration[] = [];
  const bodyInherits: RootStyleDeclaration[] = [];
  let unsupported = false;
  root.walkRules((rule) => {
    if (isKeyframeChild(rule)) return;
    let selectorInfo: Omit<RootStyleDeclaration, 'declaration' | 'rule' | 'context'>;
    try {
      selectorInfo = rootSelectorInfo(rule);
    } catch {
      return;
    }
    if (selectorInfo.rootKinds.size === 0) return;
    rule.walkDecls((declaration) => {
      const item: RootStyleDeclaration = {
        declaration,
        rule,
        ...selectorInfo,
        context: atRuleContext(rule),
      };
      rootDeclarations.push(item);
      if (
        selectorInfo.rootKinds.has('body') &&
        decodeCssEscapes(declaration.value).trim().toLowerCase() === 'inherit'
      ) {
        if (
          !selectorInfo.bodyOnly ||
          decodeCssEscapes(declaration.prop).toLowerCase() !== 'line-height'
        )
          unsupported = true;
        else bodyInherits.push(item);
      }
    });
  });

  if (bodyInherits.length === 0) return !unsupported;
  if (unsupported) return false;
  for (const body of bodyInherits) {
    const related = rootDeclarations.filter((candidate) => {
      if (candidate.declaration === body.declaration) return false;
      const property = decodeCssEscapes(candidate.declaration.prop).toLowerCase();
      return property === 'line-height' || property === 'font' || property === 'all';
    });
    if (related.length !== 1) return false;
    const candidate = related[0];
    if (
      candidate === undefined ||
      candidate.hasComplexRoot ||
      candidate.context !== body.context ||
      decodeCssEscapes(candidate.declaration.prop).toLowerCase() !== 'line-height' ||
      (!candidate.rootKinds.has('html') && !candidate.rootKinds.has('root')) ||
      !/^(?:normal|(?:\d+(?:\.\d+)?|\.\d+))$/iu.test(
        decodeCssEscapes(candidate.declaration.value).trim(),
      )
    )
      return false;
    body.declaration.value = candidate.declaration.value;
  }
  return true;
}

const CONTAINER_QUERY_KEYWORDS = new Set([
  'not',
  'and',
  'or',
  'none',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer',
]);

const ANIMATION_NAME_PROPS = new Set([
  'animation',
  'animation-name',
  '-webkit-animation',
  '-webkit-animation-name',
]);

function rewriteContainerAtRuleParams(params: string, instanceId: string): string {
  const parsed = valueParser(params);
  let atSegmentStart = true;
  for (const node of parsed.nodes) {
    if (node.type === 'space' || node.type === 'comment') continue;
    if (node.type === 'div' && node.value === ',') {
      atSegmentStart = true;
      continue;
    }
    if (atSegmentStart) {
      atSegmentStart = false;
      if (
        node.type === 'word' &&
        !CONTAINER_QUERY_KEYWORDS.has(decodeCssEscapes(node.value).toLowerCase())
      ) {
        node.value = `${instanceId}-${node.value}`;
      }
    }
  }
  return valueParser.stringify(parsed.nodes);
}

function rewriteContainerNameList(nodes: valueParser.Node[], instanceId: string): void {
  for (const node of nodes) {
    if (node.type === 'word') {
      const lower = decodeCssEscapes(node.value).toLowerCase();
      if (!CONTAINER_QUERY_KEYWORDS.has(lower)) {
        node.value = `${instanceId}-${node.value}`;
      }
    }
  }
}

function rewriteContainerDeclarationValue(
  propLower: string,
  value: string,
  instanceId: string,
): string {
  if (propLower === 'container-name') {
    const parsed = valueParser(value);
    rewriteContainerNameList(parsed.nodes, instanceId);
    return valueParser.stringify(parsed.nodes);
  }
  if (propLower === 'container') {
    const parsed = valueParser(value);
    const slashIndex = parsed.nodes.findIndex(
      (node) => node.type === 'div' && node.value.trim() === '/',
    );
    const nameNodes = slashIndex === -1 ? parsed.nodes : parsed.nodes.slice(0, slashIndex);
    rewriteContainerNameList(nameNodes, instanceId);
    return valueParser.stringify(parsed.nodes);
  }
  return value;
}

function transformAtRules(
  root: Root,
  options: ScopeCssOptions,
): { keyframes: Map<string, string>; fontFamilies: Map<string, string>; failed: boolean } {
  const keyframes = new Map<string, string>();
  const fontFamilies = new Map<string, string>();
  let failed = false;

  root.walkAtRules((atRule: AtRule) => {
    const name = decodedAtRuleName(atRule);
    if (!SUPPORTED_AT_RULES.has(name) || (name === 'layer' && atRule.params.trim() === '')) {
      failed = true;
      return;
    }
    if (name === 'keyframes' || name === '-webkit-keyframes') {
      const original = firstName(atRule.params);
      if (original !== undefined) {
        const namespaced = `${options.instanceId}-${original}`;
        keyframes.set(original, namespaced);
        const value = valueParser(atRule.params);
        const token = value.nodes.find((node) => node.type === 'word' || node.type === 'string');
        if (token !== undefined) token.value = namespaced;
        atRule.params = valueParser.stringify(value.nodes);
      }
    }
    if (name === 'property' && atRule.params.trim().startsWith('--')) {
      atRule.params = namespacedProperty(atRule.params.trim(), options.instanceId);
    }
    if (name === 'layer') atRule.params = rewriteLayerParams(atRule.params, options.instanceId);
    if (name === 'container') {
      atRule.params = rewriteContainerAtRuleParams(atRule.params, options.instanceId);
    }
    if (name === 'font-face') {
      atRule.walkDecls('font-family', (declaration) => {
        const family = firstFamily(declaration.value);
        if (family === undefined) return;
        const namespaced = `${options.instanceId}-${family}`;
        fontFamilies.set(family, namespaced);
        declaration.value = rewriteFamilyList(declaration.value, new Map([[family, namespaced]]));
      });
    }
  });

  return { keyframes, fontFamilies, failed };
}

function transformRuleSelector(
  rule: Rule,
  options: ScopeCssOptions,
  ids: ReadonlyMap<string, string>,
  referencedIds: Set<string>,
): boolean {
  const ast = parseSelector(rule.selector);
  let missingReference = false;
  ast.each((selector) => {
    selector.walkIds((node) => {
      referencedIds.add(node.value);
      const replacement = ids.get(node.value);
      if (replacement === undefined) missingReference = true;
      else node.value = replacement;
    });
    selector.walkAttributes((attribute) => {
      if (!rewriteAttributeSelector(attribute, ids, referencedIds)) missingReference = true;
    });
    if (!rewriteSelectorTree(selector, options.instanceId)) missingReference = true;
  });
  rule.selector = ast.toString();
  return !missingReference;
}

function rewriteValueNames(value: string, names: ReadonlyMap<string, string>): string {
  if (names.size === 0) return value;
  const parsed = valueParser(value);
  parsed.walk((node) => {
    if (node.type === 'function') return false;
    if (node.type !== 'word' && node.type !== 'string') return undefined;
    const replacement = names.get(node.value);
    if (replacement !== undefined) node.value = replacement;
    return undefined;
  });
  return valueParser.stringify(parsed.nodes);
}

export function scopeCss(css: string, options: ScopeCssOptions): Result<ScopedCss> {
  if (!isValidInstanceId(options.instanceId))
    return adaptationFailure(options, 'namespace-collision');
  let root: Root;
  try {
    root = postcss.parse(css, { from: undefined });
  } catch {
    return adaptationFailure(options, 'css-parse');
  }
  if (!canResolveRootInherit(root)) return adaptationFailure(options, 'selector-global');
  if (rootFontSizeConflict(root)) return adaptationFailure(options, 'selector-global');

  const transformed = transformAtRules(root, options);
  if (transformed.failed) return adaptationFailure(options, 'at-rule-unsupported');

  const ids = options.idMap ?? new Map<string, string>();
  const referencedIds = new Set<string>();
  let invalidSelector = false;
  root.walkRules((rule) => {
    if (isKeyframeChild(rule)) return;
    try {
      if (!transformRuleSelector(rule, options, ids, referencedIds)) invalidSelector = true;
    } catch {
      invalidSelector = true;
    }
  });
  if (invalidSelector) return adaptationFailure(options, 'html-reference');

  let unsafeFixed = false;
  let missingFragment = false;
  root.walkDecls((declaration) => {
    const propLower = decodeCssEscapes(declaration.prop).toLowerCase();
    if (
      propLower === 'position' &&
      decodeCssEscapes(declaration.value).trim().toLowerCase() === 'fixed'
    )
      unsafeFixed = true;
    if (declaration.prop.startsWith('--'))
      declaration.prop = namespacedProperty(declaration.prop, options.instanceId);
    if (propLower === 'font-family') {
      declaration.value = rewriteFamilyList(declaration.value, transformed.fontFamilies);
    }
    const rewritten = rewriteCssValue(declaration.value, options.instanceId, ids);
    if (rewritten.missingId !== undefined) missingFragment = true;
    let nextValue = rewriteContainerDeclarationValue(
      propLower,
      rewritten.value,
      options.instanceId,
    );
    if (ANIMATION_NAME_PROPS.has(propLower)) {
      nextValue = rewriteValueNames(nextValue, transformed.keyframes);
    }
    declaration.value = nextValue;
  });

  if (missingFragment) return adaptationFailure(options, 'html-reference');
  if (unsafeFixed) return adaptationFailure(options, 'selector-global');
  return {
    ok: true,
    value: {
      css: root.toString(),
      scopeSelector: makeScopeSelector(options.instanceId),
      referencedIds: [...referencedIds],
    },
  };
}

function posOfNode(node: {
  readonly source?: { readonly start?: { readonly line: number; readonly column: number } };
}): {
  readonly line: number;
  readonly column: number;
} {
  return {
    line: node.source?.start?.line ?? 1,
    column: node.source?.start?.column ?? 1,
  };
}

/**
 * 面向自定义板块审计的结构化 CSS 作用域检查：保留原有 `scopeCss` 的同时，
 * 针对 `@import`、`@font-face`、`position: fixed` 与语法解析错误给出精确 1-based `line` / `column`。
 */
export function inspectCssScope(
  css: string,
  options: InspectCssScopeOptions = {},
): ScopeCssInspectionResult {
  const instanceId = options.instanceId ?? 'i-inspect';
  if (!isValidInstanceId(instanceId)) {
    return {
      ok: false,
      diagnostics: [
        {
          reason: 'namespace-collision',
          detail: `invalid instanceId "${instanceId}"`,
          line: 1,
          column: 1,
        },
      ],
    };
  }

  let root: Root;
  try {
    root = postcss.parse(css, { from: undefined });
  } catch (error) {
    const syntax = error as {
      readonly reason?: string;
      readonly message?: string;
      readonly line?: number;
      readonly column?: number;
    };
    return {
      ok: false,
      diagnostics: [
        {
          reason: 'css-parse',
          detail: syntax.reason ?? syntax.message ?? 'CSS syntax error',
          line: typeof syntax.line === 'number' && syntax.line >= 1 ? syntax.line : 1,
          column: typeof syntax.column === 'number' && syntax.column >= 1 ? syntax.column : 1,
        },
      ],
    };
  }

  const diagnostics: ScopeCssDiagnostic[] = [];
  const allowFontFace = options.allowFontFace === true;

  if (!canResolveRootInherit(root)) {
    diagnostics.push({
      reason: 'selector-global',
      detail: 'unsupported root inherit rule on html/body/:root',
      line: 1,
      column: 1,
    });
  }
  if (rootFontSizeConflict(root)) {
    diagnostics.push({
      reason: 'selector-global',
      detail: 'root font-size override conflicts with rem units',
      line: 1,
      column: 1,
    });
  }

  const keyframes = new Map<string, string>();
  const fontFamilies = new Map<string, string>();

  root.walkAtRules((atRule: AtRule) => {
    const name = decodedAtRuleName(atRule);
    const pos = posOfNode(atRule);
    if (name === 'import') {
      diagnostics.push({
        reason: 'at-rule-import',
        detail: '@import is forbidden in scoped block CSS',
        ...pos,
      });
      return;
    }
    if (name === 'font-face' && !allowFontFace) {
      diagnostics.push({
        reason: 'at-rule-font-face',
        detail: '@font-face is forbidden in custom block CSS',
        ...pos,
      });
      return;
    }
    if (!SUPPORTED_AT_RULES.has(name) || (name === 'layer' && atRule.params.trim() === '')) {
      diagnostics.push({
        reason: 'at-rule-unsupported',
        detail: `unsupported @${name} rule`,
        ...pos,
      });
      return;
    }
    if (name === 'keyframes' || name === '-webkit-keyframes') {
      const original = firstName(atRule.params);
      if (original !== undefined) {
        const namespaced = `${instanceId}-${original}`;
        keyframes.set(original, namespaced);
        const value = valueParser(atRule.params);
        const token = value.nodes.find((node) => node.type === 'word' || node.type === 'string');
        if (token !== undefined) token.value = namespaced;
        atRule.params = valueParser.stringify(value.nodes);
      }
    }
    if (name === 'property' && atRule.params.trim().startsWith('--')) {
      atRule.params = namespacedProperty(atRule.params.trim(), instanceId);
    }
    if (name === 'layer') {
      atRule.params = rewriteLayerParams(atRule.params, instanceId);
    }
    if (name === 'container') {
      atRule.params = rewriteContainerAtRuleParams(atRule.params, instanceId);
    }
    if (name === 'font-face') {
      atRule.walkDecls('font-family', (declaration) => {
        const family = firstFamily(declaration.value);
        if (family === undefined) return;
        const namespaced = `${instanceId}-${family}`;
        fontFamilies.set(family, namespaced);
        declaration.value = rewriteFamilyList(declaration.value, new Map([[family, namespaced]]));
      });
    }
  });

  const ids = options.idMap ?? new Map<string, string>();
  const referencedIds = new Set<string>();
  const scopeOpts: ScopeCssOptions = {
    blockId: 'inspect',
    resource: 'style.css',
    instanceId,
    idMap: ids,
  };
  root.walkRules((rule) => {
    if (isKeyframeChild(rule)) return;
    const pos = posOfNode(rule);
    try {
      if (!transformRuleSelector(rule, scopeOpts, ids, referencedIds)) {
        diagnostics.push({
          reason: 'html-reference',
          detail: `unmapped selector reference "${rule.selector}"`,
          ...pos,
        });
      }
    } catch {
      diagnostics.push({
        reason: 'selector-parse',
        detail: `invalid selector "${rule.selector}"`,
        ...pos,
      });
    }
  });

  root.walkDecls((declaration) => {
    const pos = posOfNode(declaration);
    const propLower = decodeCssEscapes(declaration.prop).toLowerCase();
    if (
      propLower === 'position' &&
      decodeCssEscapes(declaration.value).trim().toLowerCase() === 'fixed'
    ) {
      diagnostics.push({
        reason: 'position-fixed',
        detail: 'position: fixed is forbidden in scoped block CSS',
        ...pos,
      });
    }
    if (declaration.prop.startsWith('--')) {
      declaration.prop = namespacedProperty(declaration.prop, instanceId);
    }
    if (propLower === 'font-family') {
      declaration.value = rewriteFamilyList(declaration.value, fontFamilies);
    }
    const rewritten = rewriteCssValue(declaration.value, instanceId, ids);
    if (rewritten.missingId !== undefined) {
      diagnostics.push({
        reason: 'html-reference',
        detail: `missing HTML id reference "${rewritten.missingId}"`,
        ...pos,
      });
    }
    let nextValue = rewriteContainerDeclarationValue(propLower, rewritten.value, instanceId);
    if (ANIMATION_NAME_PROPS.has(propLower)) {
      nextValue = rewriteValueNames(nextValue, keyframes);
    }
    declaration.value = nextValue;
  });

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  return {
    ok: true,
    scoped: {
      css: root.toString(),
      scopeSelector: makeScopeSelector(instanceId),
      referencedIds: [...referencedIds],
    },
    diagnostics: [],
  };
}
