/**
 * 原型预览与视觉拍图审计共用的 HTML 片段与 CSS 安全清洗（复用本包 `parse5` 依赖）。
 *
 * 仅用于隔离原型实验室预览、缩略图渲染与离屏拍图审计，不改变正式区块构建管线。
 */

import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';

import { decodeCssEscapes } from './css-values.js';

type HtmlNode = DefaultTreeAdapterMap['node'];

export interface ScannedHtmlTag {
  readonly tagName: string;
  readonly attrs: readonly { readonly name: string; readonly value: string }[];
  readonly line: number;
}

const FORBIDDEN_ELEMENTS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'style',
  'link',
  'meta',
  'base',
  'form',
  'noscript',
  'template',
  'set',
  'animate',
  'animatetransform',
  'animatemotion',
  'mpath',
]);

const FORBIDDEN_ATTRS = new Set([
  'srcdoc',
  'formaction',
  'action',
  'srcset',
  'imagesrcset',
  'ping',
]);

const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'poster', 'data', 'background']);

function stripControlAndWhitespace(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    const ch = value[i]!;
    if (code > 0x1f && code !== 0x7f && !/\s/u.test(ch)) {
      out += ch;
    }
  }
  return out;
}

function isSafeImageDataUri(compact: string, allowSvgDataUri: boolean): boolean {
  if (allowSvgDataUri && /^data:image\/svg\+xml;base64,/iu.test(compact)) {
    return true;
  }
  return /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/iu.test(compact);
}

function isSafeLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function isSafeAttrUrl(
  tagName: string,
  attrName: string,
  rawValue: string,
  allowSvgDataUri: boolean,
): boolean {
  const trimmed = rawValue.trim();
  if (trimmed === '' || trimmed.startsWith('#')) {
    return true;
  }
  const compact = stripControlAndWhitespace(trimmed);
  if (compact.startsWith('//')) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(compact)) {
    if (tagName === 'a' && attrName === 'href') {
      return /^(?:https?|mailto|tel):/iu.test(compact);
    }
    if (attrName === 'src' || attrName === 'poster') {
      return (
        isSafeImageDataUri(compact, attrName === 'src' && allowSvgDataUri) ||
        compact.toLowerCase().startsWith('blob:') ||
        isSafeLoopbackHttpUrl(trimmed)
      );
    }
    return false;
  }
  return true;
}

function sanitizeNodeChildren(parent: { childNodes?: HtmlNode[] }, allowSvgDataUri: boolean): void {
  const children = parent.childNodes;
  if (!Array.isArray(children) || children.length === 0) {
    return;
  }
  const nextChildren: HtmlNode[] = [];
  for (const child of children) {
    const nodeName = child.nodeName.toLowerCase();
    if (nodeName === '#comment') {
      continue;
    }
    if ('tagName' in child) {
      const elem = child;
      const tag = elem.tagName.toLowerCase();
      if (FORBIDDEN_ELEMENTS.has(tag)) {
        continue;
      }
      if (Array.isArray(elem.attrs)) {
        elem.attrs = elem.attrs.flatMap((attr) => {
          const name =
            attr.prefix !== undefined && attr.prefix !== ''
              ? `${attr.prefix}:${attr.name}`.toLowerCase()
              : attr.name.toLowerCase();
          if (name.startsWith('on') || FORBIDDEN_ATTRS.has(name)) {
            return [];
          }
          if (URL_ATTRS.has(name) && !isSafeAttrUrl(tag, name, attr.value, allowSvgDataUri)) {
            return [];
          }
          if (name === 'style') {
            return [{ ...attr, value: sanitizePrototypeCss(attr.value) }];
          }
          return [attr];
        });
      }
      sanitizeNodeChildren(elem, allowSvgDataUri);
    }
    nextChildren.push(child);
  }
  parent.childNodes = nextChildren;
}

/**
 * 使用 `parse5` 清洗原型 HTML 片段：移除危险标签、事件属性与不安全 URI。
 */
export function sanitizePrototypeFragmentHtml(
  html: string,
  options?: { readonly allowSvgDataUri?: boolean },
): string {
  const fragment = parseFragment(html);
  sanitizeNodeChildren(fragment, options?.allowSvgDataUri === true);
  return serialize(fragment);
}

/**
 * 使用 `parse5` 扫描原型 HTML 标签、属性与起始行号（覆盖 `<template>` 内容，替代易绕过的正则）。
 */
export function scanPrototypeHtmlTags(html: string): readonly ScannedHtmlTag[] {
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  const tags: ScannedHtmlTag[] = [];
  const visit = (node: HtmlNode): void => {
    if ('tagName' in node) {
      tags.push({
        tagName: node.tagName.toLowerCase(),
        attrs: (node.attrs ?? []).map((attr) => ({
          name:
            attr.prefix !== undefined && attr.prefix !== ''
              ? `${attr.prefix}:${attr.name}`
              : attr.name,
          value: attr.value,
        })),
        line: node.sourceCodeLocation?.startLine ?? 1,
      });
      if (node.tagName.toLowerCase() === 'template' && 'content' in node) {
        visit(node.content);
      }
    }
    if ('childNodes' in node && Array.isArray(node.childNodes)) {
      for (const child of node.childNodes) {
        visit(child);
      }
    }
  };
  visit(fragment);
  return tags;
}

function isSafeSanitizedCssUrl(rawValue: string): boolean {
  const raw = decodeCssEscapes(rawValue.trim()).trim();
  if (raw === '' || raw.startsWith('#')) {
    return true;
  }
  const compact = stripControlAndWhitespace(raw);
  if (
    /^data:(?:image\/(?:png|jpe?g|webp|gif|avif)|font\/(?:woff2?|ttf|otf));base64,/iu.test(compact)
  ) {
    return true;
  }
  if (compact.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(compact)) {
    return false;
  }
  return true;
}

function readCssQuotedString(css: string, start: number): number {
  const quote = css[start]!;
  let i = start + 1;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return css.length;
}

function readCssComment(css: string, start: number): number {
  const close = css.indexOf('*/', start + 2);
  return close === -1 ? css.length : close + 2;
}

function readCssIdent(css: string, start: number): number {
  let i = start;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '\\') {
      i += 1;
      if (i < css.length && /[0-9a-fA-F]/u.test(css[i]!)) {
        let hexCount = 0;
        while (i < css.length && hexCount < 6 && /[0-9a-fA-F]/u.test(css[i]!)) {
          i += 1;
          hexCount += 1;
        }
        if (i < css.length && /\s/u.test(css[i]!)) {
          if (css[i] === '\r' && css[i + 1] === '\n') i += 2;
          else i += 1;
        }
      } else if (i < css.length) {
        i += 1;
      }
      continue;
    }
    if (/[a-zA-Z0-9_-]/u.test(ch) || (ch.codePointAt(0) ?? 0) >= 0x80) {
      i += 1;
      continue;
    }
    break;
  }
  return i;
}

function readMatchingParen(css: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  while (i < css.length && depth > 0) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      i = readCssQuotedString(css, i);
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      i = readCssComment(css, i);
      continue;
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  return i;
}

function stripCssAtImports(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const end = readCssQuotedString(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = readCssComment(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '\\') {
      const end = Math.min(i + 2, css.length);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '@') {
      const nameEnd = readCssIdent(css, i + 1);
      const rawName = css.slice(i + 1, nameEnd);
      if (decodeCssEscapes(rawName).toLowerCase() === 'import') {
        let j = nameEnd;
        let parenDepth = 0;
        while (j < css.length) {
          const cur = css[j]!;
          if (cur === '"' || cur === "'") {
            j = readCssQuotedString(css, j);
            continue;
          }
          if (cur === '/' && css[j + 1] === '*') {
            j = readCssComment(css, j);
            continue;
          }
          if (cur === '\\') {
            j += 2;
            continue;
          }
          if (cur === '(') parenDepth += 1;
          else if (cur === ')' && parenDepth > 0) parenDepth -= 1;
          else if (cur === ';' && parenDepth === 0) {
            j += 1;
            break;
          }
          j += 1;
        }
        i = j;
        continue;
      }
      out += css.slice(i, nameEnd);
      i = nameEnd;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function readCssQuotedStringChecked(
  css: string,
  start: number,
): { readonly end: number; readonly closed: boolean } {
  const quote = css[start]!;
  let i = start + 1;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return { end: i + 1, closed: true };
    }
    i += 1;
  }
  return { end: css.length, closed: false };
}

function stripCssCommentsForUrlArg(inner: string): string | null {
  let out = '';
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i]!;
    if (ch === '"' || ch === "'") {
      const { end, closed } = readCssQuotedStringChecked(inner, i);
      if (!closed) {
        return null;
      }
      out += inner.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && inner[i + 1] === '*') {
      const close = inner.indexOf('*/', i + 2);
      if (close === -1) {
        return null;
      }
      i = close + 2;
      continue;
    }
    if (ch === '\\') {
      const end = Math.min(i + 2, inner.length);
      out += inner.slice(i, end);
      i = end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractCssFunctionRawArg(inner: string): string | null {
  const uncommented = stripCssCommentsForUrlArg(inner);
  if (uncommented === null) {
    return null;
  }
  const trimmed = uncommented.trim();
  if (trimmed === '') {
    return '';
  }
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    const { end, closed } = readCssQuotedStringChecked(trimmed, 0);
    if (!closed || trimmed.slice(end).trim() !== '') {
      return null;
    }
    return trimmed.slice(1, end - 1);
  }
  // Unquoted url(...) token must not contain unescaped quotes or whitespace.
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || /\s/u.test(ch)) {
      return null;
    }
  }
  return trimmed;
}

function isSafeExtractedCssUrl(rawValue: string | null): boolean {
  return rawValue !== null && isSafeSanitizedCssUrl(rawValue);
}

function hasUnsafeUrlInImageFunction(argsCss: string): boolean {
  let i = 0;
  while (i < argsCss.length) {
    const ch = argsCss[i]!;
    if (ch === '"' || ch === "'") {
      const { end, closed } = readCssQuotedStringChecked(argsCss, i);
      if (!closed) {
        return true;
      }
      const inner = argsCss.slice(i + 1, end - 1);
      if (!isSafeSanitizedCssUrl(inner)) {
        return true;
      }
      i = end;
      continue;
    }
    if (ch === '/' && argsCss[i + 1] === '*') {
      i = readCssComment(argsCss, i);
      continue;
    }
    if (/[a-zA-Z_\\-]/u.test(ch) || (ch.codePointAt(0) ?? 0) >= 0x80) {
      const identEnd = readCssIdent(argsCss, i);
      const decodedName = decodeCssEscapes(argsCss.slice(i, identEnd)).toLowerCase();
      if (argsCss[identEnd] === '(') {
        const closeEnd = readMatchingParen(argsCss, identEnd);
        const hasClose = closeEnd > identEnd + 1 && argsCss[closeEnd - 1] === ')';
        const inner = argsCss.slice(identEnd + 1, hasClose ? closeEnd - 1 : closeEnd);
        if (decodedName === 'url') {
          if (!isSafeExtractedCssUrl(extractCssFunctionRawArg(inner))) {
            return true;
          }
        } else if (IMAGE_URL_FUNCTIONS.has(decodedName) && hasUnsafeUrlInImageFunction(inner)) {
          return true;
        }
        i = closeEnd;
        continue;
      }
      i = identEnd;
      continue;
    }
    i += 1;
  }
  return false;
}

const IMAGE_URL_FUNCTIONS = new Set(['image-set', '-webkit-image-set', 'image', 'src']);

function sanitizeCssUrlFunctions(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '"' || ch === "'") {
      const end = readCssQuotedString(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = readCssComment(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (/[a-zA-Z_\\-]/u.test(ch) || (ch.codePointAt(0) ?? 0) >= 0x80) {
      const identEnd = readCssIdent(css, i);
      const rawName = css.slice(i, identEnd);
      const decodedName = decodeCssEscapes(rawName).toLowerCase();
      if (css[identEnd] === '(') {
        const closeEnd = readMatchingParen(css, identEnd);
        const hasClose = closeEnd > identEnd + 1 && css[closeEnd - 1] === ')';
        const inner = css.slice(identEnd + 1, hasClose ? closeEnd - 1 : closeEnd);
        if (decodedName === 'url') {
          out += isSafeExtractedCssUrl(extractCssFunctionRawArg(inner))
            ? css.slice(i, closeEnd)
            : 'none';
          i = closeEnd;
          continue;
        }
        if (IMAGE_URL_FUNCTIONS.has(decodedName)) {
          out += hasUnsafeUrlInImageFunction(inner) ? 'none' : css.slice(i, closeEnd);
          i = closeEnd;
          continue;
        }
        out += css.slice(i, identEnd + 1) + sanitizeCssUrlFunctions(inner) + (hasClose ? ')' : '');
        i = closeEnd;
        continue;
      }
      out += rawName;
      i = identEnd;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function escapeStyleCloseTag(css: string): string {
  const escaped = css.replace(/<\/style/giu, '<\\/style');
  if (!escaped.includes('\\')) {
    return escaped;
  }
  // If backslash escapes spell `</style`, replace the raw backslash-escaped match without touching other escapes (e.g. `\"`).
  return escaped.replace(
    /(?:<|\\0*3[cC]\s?)(?:\/|\\0*2[fF]\s?)(?:s|\\0*73\s?|\\0*53\s?)(?:t|\\0*74\s?|\\0*54\s?)(?:y|\\0*79\s?|\\0*59\s?)(?:l|\\0*6[cC]\s?|\\0*4[cC]\s?)(?:e|\\0*65\s?|\\0*45\s?)/gu,
    '<\\/style',
  );
}

function stripCssAtImportsFixedPoint(css: string): string {
  let current = css;
  for (let pass = 0; pass < 8; pass += 1) {
    const next = stripCssAtImports(current);
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current;
}

/**
 * 清洗即将内联进 `<style>` 标签的原型 CSS：依次清除（含嵌套与反斜杠转义的）`@import`、
 * 拦截外网或畸形 `url(...)` / `image-set(...)` / `-webkit-image-set(...)` / `image(...)` / `src(...)`，
 * 最后统一转义 `</style`，同时保留引号内的转义字符（如 `content:"\""`）。
 */
export function sanitizePrototypeCss(css: string): string {
  return escapeStyleCloseTag(sanitizeCssUrlFunctions(stripCssAtImportsFixedPoint(css)));
}
