import { parseFragment, serialize } from 'parse5';

import type { Result } from './types.js';
import {
  adaptationFailure,
  isValidInstanceId,
  type AdaptationContext,
} from './adaptation-utils.js';
import { rewriteInlineStyle } from './css-values.js';

interface HtmlNode {
  nodeName?: string;
  tagName?: string;
  parentNode?: HtmlNode;
  childNodes?: HtmlNode[];
  attrs?: Array<{ name: string; value: string }>;
  value?: string;
}

export interface NamespaceHtmlOptions extends AdaptationContext {
  readonly instanceId: string;
}

export interface NamespacedHtml {
  readonly html: string;
  readonly idMap: ReadonlyMap<string, string>;
  readonly scriptExcluded: boolean;
}

const ID_REFERENCE_LISTS = new Set([
  'aria-activedescendant',
  'aria-controls',
  'aria-describedby',
  'aria-details',
  'aria-errormessage',
  'aria-flowto',
  'aria-labelledby',
  'aria-owns',
  'for',
  'headers',
  'list',
]);

const URL_FRAGMENT_ATTRIBUTES = new Set([
  'clip-path',
  'cursor',
  'fill',
  'filter',
  'marker-end',
  'marker-mid',
  'marker-start',
  'mask',
  'stroke',
  'style',
]);

function walk(node: HtmlNode, visit: (node: HtmlNode) => void): void {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
}

function mapReferenceList(value: string, ids: ReadonlyMap<string, string>): string | undefined {
  const references = value.trim().split(/\s+/u).filter(Boolean);
  const rewritten: string[] = [];
  for (const reference of references) {
    const id = ids.get(reference);
    if (id === undefined) return undefined;
    rewritten.push(id);
  }
  return rewritten.join(' ');
}

function mapFragmentLink(value: string, ids: ReadonlyMap<string, string>): string | undefined {
  if (!value.startsWith('#')) return value;
  const id = ids.get(value.slice(1));
  return id === undefined ? undefined : `#${id}`;
}

export function namespaceHtml(html: string, options: NamespaceHtmlOptions): Result<NamespacedHtml> {
  if (!isValidInstanceId(options.instanceId)) {
    return adaptationFailure(options, 'namespace-collision');
  }

  const fragment = parseFragment(html);
  const root = fragment as unknown as HtmlNode;
  const idMap = new Map<string, string>();
  let duplicateId = false;
  let hasUnsupportedStylesheet = false;
  let reservedAttribute = false;

  walk(root, (node) => {
    if (
      node.attrs?.some(
        (attribute) => attribute.name === 'data-psb-instance' || attribute.name === 'data-psb-root',
      )
    ) {
      reservedAttribute = true;
    }
    if (node.tagName === 'script' || node.tagName === 'style') return;
    const id = node.attrs?.find((attribute) => attribute.name === 'id')?.value;
    if (id === undefined || id === '') return;
    if (idMap.has(id)) {
      duplicateId = true;
      return;
    }
    idMap.set(id, `${options.instanceId}--${id}`);
  });

  if (reservedAttribute) return adaptationFailure(options, 'namespace-collision');
  if (duplicateId) return adaptationFailure(options, 'namespace-collision');

  let scriptExcluded = false;
  let referenceError = false;

  const rewriteNode = (node: HtmlNode): void => {
    const retained: HtmlNode[] = [];
    for (const child of node.childNodes ?? []) {
      if (child.tagName === 'script') {
        scriptExcluded = true;
        continue;
      }
      if (child.tagName === 'style') {
        hasUnsupportedStylesheet = true;
        continue;
      }
      rewriteNode(child);
      retained.push(child);
    }
    if (node.childNodes !== undefined) node.childNodes = retained;

    if (node.tagName === 'link') {
      const rel = node.attrs?.find((attribute) => attribute.name === 'rel')?.value ?? '';
      if (rel.toLowerCase().split(/\s+/u).includes('stylesheet')) {
        hasUnsupportedStylesheet = true;
      }
    }
    if (node.attrs !== undefined) {
      const nextAttrs = node.attrs.filter((attribute) => !/^on[a-z]+$/iu.test(attribute.name));
      node.attrs = nextAttrs;
    }
    for (const attribute of node.attrs ?? []) {
      if (attribute.name === 'id') {
        attribute.value = idMap.get(attribute.value) ?? attribute.value;
        continue;
      }

      if (ID_REFERENCE_LISTS.has(attribute.name)) {
        const rewritten = mapReferenceList(attribute.value, idMap);
        if (rewritten === undefined) referenceError = true;
        else attribute.value = rewritten;
        continue;
      }

      if (attribute.name === 'href' || attribute.name === 'xlink:href') {
        const rewritten = mapFragmentLink(attribute.value, idMap);
        if (rewritten === undefined) referenceError = true;
        else attribute.value = rewritten;
        continue;
      }

      if (URL_FRAGMENT_ATTRIBUTES.has(attribute.name)) {
        const rewritten = rewriteInlineStyle(attribute.value, options.instanceId, idMap);
        if (rewritten.missingId !== undefined) referenceError = true;
        else attribute.value = rewritten.value;
      }
    }
  };

  rewriteNode(root);

  if (hasUnsupportedStylesheet) return adaptationFailure(options, 'at-rule-unsupported');
  if (referenceError) return adaptationFailure(options, 'html-reference');

  walk(root, (node) => {
    if (node.tagName === undefined) return;
    node.attrs ??= [];
    node.attrs.push({ name: 'data-psb-instance', value: options.instanceId });
    if (node.parentNode === root)
      node.attrs.push({ name: 'data-psb-root', value: options.instanceId });
  });

  const output = serialize(fragment);
  return {
    ok: true,
    value: { html: output, idMap, scriptExcluded },
  };
}
