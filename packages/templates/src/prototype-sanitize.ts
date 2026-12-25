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
]);

const FORBIDDEN_ATTRS = new Set(['srcdoc', 'formaction', 'action']);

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

function isSafeAttrUrl(attrName: string, rawValue: string, allowSvgDataUri: boolean): boolean {
  const trimmed = rawValue.trim();
  if (trimmed === '' || trimmed.startsWith('#')) {
    return true;
  }
  const compact = stripControlAndWhitespace(trimmed);
  if (compact.startsWith('//')) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(compact)) {
    if (attrName === 'href') {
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
        elem.attrs = elem.attrs.filter((attr) => {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on') || FORBIDDEN_ATTRS.has(name)) {
            return false;
          }
          if (URL_ATTRS.has(name) && !isSafeAttrUrl(name, attr.value, allowSvgDataUri)) {
            return false;
          }
          return true;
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
        attrs: (node.attrs ?? []).map((attr) => ({ name: attr.name, value: attr.value })),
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

/**
 * 清洗即将内联进 `<style>` 标签的原型 CSS：转义 `</style` 并拦截（含反斜杠转义后的）外网 `url(...)` 与 `@import`。
 */
export function sanitizePrototypeCss(css: string): string {
  const decoded = decodeCssEscapes(css);
  const working =
    /<\/style|@import\b|(?:url|image-set|-webkit-image-set|image|src)\s*\(/iu.test(decoded) &&
    decoded !== css
      ? decoded
      : css;
  return working
    .replace(/<\/style/giu, '<\\/style')
    .replace(/@import\b[^;]*;?/giu, '')
    .replace(
      /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu,
      (full, d?: string, s?: string, u?: string) => {
        const raw = decodeCssEscapes((d ?? s ?? u ?? '').trim()).trim();
        if (raw === '' || raw.startsWith('#')) {
          return full;
        }
        const compact = stripControlAndWhitespace(raw);
        if (
          /^data:(?:image\/(?:png|jpe?g|webp|gif|avif)|font\/(?:woff2?|ttf|otf));base64,/iu.test(
            compact,
          )
        ) {
          return full;
        }
        if (compact.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(compact)) {
          return 'none';
        }
        return full;
      },
    );
}
