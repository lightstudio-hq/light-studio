import { createHash } from 'node:crypto';
import {
  isDefaultFocalPoint,
  isSafeExternalUrl,
  normalizeFocalPoint,
  type ExifSummary,
  type LinkRole,
  type ParamItem,
  type Params,
} from '@psb/core-schema';
import { parseFragment, serialize } from 'parse5';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import valueParser from 'postcss-value-parser';
import type { BlockBundle } from './block-load.js';
import { reinstanceBlock } from './reinstance-block.js';
import { adaptBlock } from './adapt-block.js';
import { parseBlockContentMarkers } from './block-markers.js';
import { decodeCssEscapes, decodedAtRuleName } from './css-values.js';
import { renderHeadingLockupHtml } from './theme-catalog.js';
import type { Result } from './types.js';

export interface BlockRenderImageVariant {
  readonly url: string;
  readonly w: number;
  readonly format: 'avif' | 'webp' | 'jpeg';
}

export interface BlockRenderItem {
  readonly image: string;
  readonly alt: string;
  readonly title: string;
  readonly href?: string;
  readonly width?: number;
  readonly height?: number;
  readonly srcset?: string;
  readonly sizes?: string;
  readonly variants?: readonly BlockRenderImageVariant[];
  readonly text?: string;
  readonly workText?: string;
  readonly sceneNote?: string;
  readonly locationName?: string;
  readonly titleOverride?: string;
  readonly textOverride?: string;
  readonly locationNameOverride?: string;
  readonly caption?: string;
  readonly exifLine?: string;
  readonly exif?: ExifSummary | null;
  readonly params?: readonly ParamItem[];
  readonly rotation?: 0 | 90 | 180 | 270 | undefined;
  readonly focalPoint?: { readonly x: number; readonly y: number } | undefined;
  readonly ambientColors?: { readonly top: string; readonly bottom: string } | undefined;
  readonly fullImage?: string | undefined;
  readonly fullAvifImage?: string | undefined;
  readonly seriesFrameCount?: number | undefined;
}
export interface BlockRenderLink {
  readonly label: string;
  readonly href: string;
  readonly external?: boolean;
  readonly role?: LinkRole;
}
interface HtmlNode {
  tagName?: string;
  nodeName?: string;
  namespaceURI?: string;
  parentNode?: HtmlNode | null;
  attrs?: Array<{ name: string; prefix?: string; value: string }>;
  childNodes?: HtmlNode[];
  content?: HtmlNode;
  value?: string;
}
export interface BlockImagePreloadCandidate {
  readonly type: 'image/avif' | 'image/webp' | 'image/jpeg';
  readonly imagesrcset: string;
  readonly imagesizes: string;
  readonly loading: 'eager' | 'lazy' | 'auto';
}
export interface PreparedBlockMarkup {
  readonly html: string;
  readonly css: string;
  readonly usedUrls: readonly string[];
  readonly styleHashes: readonly string[];
  readonly preloadCandidates: readonly BlockImagePreloadCandidate[];
}

export function escapeBlockText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cleanText(value: string | undefined | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 四级随图文字装配：
 * 1. 板块局部覆写（textOverride > titleOverride）
 * 2. 组照场景备注（sceneNote）
 * 3. 所属作品说明/标题（workText）
 * 4. 照片自身说明/地点（text > titleOverride/title > locationName）
 * 严禁把文件名兜底充当图注；缺项连同分隔符一并折叠。
 */
export function assembleItemCaption(
  item: Pick<
    BlockRenderItem,
    | 'titleOverride'
    | 'textOverride'
    | 'locationNameOverride'
    | 'sceneNote'
    | 'title'
    | 'workText'
    | 'text'
    | 'locationName'
  >,
): string {
  const narrative =
    cleanText(item.textOverride) ||
    cleanText(item.sceneNote) ||
    cleanText(item.workText) ||
    cleanText(item.text);
  if (narrative !== '') return narrative;
  const title = cleanText(item.titleOverride) || cleanText(item.title);
  if (title !== '') return title;
  return cleanText(item.locationNameOverride) || cleanText(item.locationName);
}

const GPS_PARAM_KEYS = new Set([
  'location',
  'gps',
  'lat',
  'lon',
  'lng',
  'latitude',
  'longitude',
  'coordinates',
]);

const STANDARD_EXIF_PARAM_ORDER = [
  'camera',
  'lens',
  'focalLength',
  'aperture',
  'shutter',
  'iso',
] as const;

function formatParamExifValue(normKey: string, rawValue: string): string {
  const cleaned = cleanText(rawValue);
  if (cleaned === '') return '';
  if (normKey === 'iso' && !/^iso\b/iu.test(cleaned)) {
    return `ISO ${cleaned}`;
  }
  return cleaned;
}

/**
 * 装配单条 EXIF 与地点摘要，按 `·` 拼接并折叠空字段，绝不产生前导、尾随或连续 `·`。
 * 当传入非空 `params`（`Asset.params`，含手动填报或编辑后的相机参数，M08-R05）时优先消费，
 * 过滤 GPS 红线键并保留 `manual` 覆写 `exif` 的优先级；否则回退 `Asset.exif`。
 */
export function assembleItemExifLine(
  exif?: ExifSummary | null,
  locationName?: string,
  params?: readonly ParamItem[],
): string {
  if (params !== undefined && params.length > 0) {
    const deduped = new Map<string, { readonly key: string; readonly item: ParamItem }>();
    for (const item of params) {
      const rawKey = item.key.trim();
      const normKey = rawKey.toLowerCase();
      if (normKey === '' || GPS_PARAM_KEYS.has(normKey)) continue;
      if (normKey === 'capturedat' && item.source === 'exif') continue;
      const value = formatParamExifValue(normKey, item.value);
      if (value === '') continue;
      const existing = deduped.get(normKey);
      if (
        existing === undefined ||
        (existing.item.source !== 'manual' && item.source === 'manual')
      ) {
        deduped.set(normKey, { key: rawKey, item });
      }
    }
    const orderedValues: string[] = [];
    const consumed = new Set<string>();
    for (const stdKey of STANDARD_EXIF_PARAM_ORDER) {
      const normKey = stdKey.toLowerCase();
      const entry = deduped.get(normKey);
      if (entry !== undefined) {
        orderedValues.push(formatParamExifValue(normKey, entry.item.value));
        consumed.add(normKey);
      }
    }
    for (const [normKey, entry] of deduped.entries()) {
      if (consumed.has(normKey)) continue;
      orderedValues.push(formatParamExifValue(normKey, entry.item.value));
    }
    return [locationName, ...orderedValues]
      .map((part) => cleanText(part))
      .filter(Boolean)
      .join(' · ');
  }

  const parts: Array<string | undefined | null> = [
    locationName,
    exif?.camera,
    exif?.lens,
    exif?.focalLength,
    exif?.aperture,
    exif?.shutter,
    exif?.iso !== null && exif?.iso !== undefined ? `ISO ${String(exif.iso)}` : undefined,
  ];
  return parts
    .map((part) => cleanText(part))
    .filter(Boolean)
    .join(' · ');
}

function renderParagraphsHtml(raw: string): string {
  const normalized = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const parts = normalized
    .split(/\n{2,}/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return parts.map((part) => `<p>${escapeBlockText(part).replaceAll('\n', '<br />')}</p>`).join('');
}

function stripControlAndWhitespace(value: string): string {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index]!;
    const code = value.charCodeAt(index);
    if (code > 0x1f && code !== 0x7f && !/\s/u.test(ch)) {
      result += ch;
    }
  }
  return result;
}

function hasControlChars(value: string, allowTabNewline: boolean): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x7f) return true;
    if (code <= 0x1f) {
      if (allowTabNewline && (code === 0x09 || code === 0x0a || code === 0x0d)) continue;
      return true;
    }
  }
  return false;
}

export function isSafeRichTextHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '' || hasControlChars(trimmed, false)) return null;
  const stripped = stripControlAndWhitespace(trimmed);
  if (
    stripped === '' ||
    stripped.startsWith('//') ||
    stripped.startsWith('/\\') ||
    stripped.startsWith('\\\\')
  ) {
    return null;
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return /\s/u.test(trimmed) ? null : trimmed;
  }
  return isSafeExternalUrl(trimmed) ? trimmed : null;
}

const RICH_DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed']);

function renderInlineMarkdown(text: string, collector?: Set<string>): string {
  const pattern = /\[([^\]\n]+)\]\(([^)\s\n]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/gu;
  let out = '';
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > lastIndex) {
      out += escapeBlockText(text.slice(lastIndex, start)).replaceAll('\n', '<br />');
    }
    if (match[1] !== undefined && match[2] !== undefined) {
      const safeHref = isSafeRichTextHref(match[2]);
      if (safeHref !== null) {
        collector?.add(safeHref);
        const extra = /^https?:\/\//i.test(safeHref)
          ? ' target="_blank" rel="noopener noreferrer"'
          : '';
        out += `<a href="${escapeBlockText(safeHref)}"${extra}>${escapeBlockText(match[1])}</a>`;
      } else {
        out += escapeBlockText(match[1]);
      }
    } else if (match[3] !== undefined) {
      out += `<strong>${escapeBlockText(match[3])}</strong>`;
    } else if (match[4] !== undefined) {
      out += `<em>${escapeBlockText(match[4])}</em>`;
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) {
    out += escapeBlockText(text.slice(lastIndex)).replaceAll('\n', '<br />');
  }
  return out;
}

function sanitizeRichTextNode(
  node: HtmlNode,
  options: {
    readonly markdownInline: boolean;
    readonly insideAnchor: boolean;
    readonly collector?: Set<string> | undefined;
  },
): string {
  if (node.nodeName === '#text') {
    const text = node.value ?? '';
    if (options.markdownInline && !options.insideAnchor) {
      return renderInlineMarkdown(text, options.collector);
    }
    return escapeBlockText(text);
  }
  const tag = node.tagName?.toLowerCase();
  if (tag !== undefined && RICH_DROP_TAGS.has(tag)) {
    return '';
  }
  const childrenHtml = (node.childNodes ?? [])
    .map((child) =>
      sanitizeRichTextNode(child, {
        ...options,
        insideAnchor: options.insideAnchor || tag === 'a',
      }),
    )
    .join('');

  if (tag === undefined) return childrenHtml;
  if (tag === 'br') return '<br />';
  if (tag === 'p') return `<p>${childrenHtml}</p>`;
  if (tag === 'strong' || tag === 'b') return `<strong>${childrenHtml}</strong>`;
  if (tag === 'em' || tag === 'i') return `<em>${childrenHtml}</em>`;
  if (tag === 'a') {
    if (options.insideAnchor) return childrenHtml;
    const rawHref =
      node.attrs?.find((attribute) => attribute.name.toLowerCase() === 'href')?.value ?? '';
    const safeHref = isSafeRichTextHref(rawHref);
    if (safeHref === null) return childrenHtml;
    options.collector?.add(safeHref);
    const extra = /^https?:\/\//i.test(safeHref)
      ? ' target="_blank" rel="noopener noreferrer"'
      : '';
    return `<a href="${escapeBlockText(safeHref)}"${extra}>${childrenHtml}</a>`;
  }
  return childrenHtml;
}

/**
 * 裁剪轻富文本 HTML 白名单清洗（基于 `parse5`）：
 * 仅保留 `<p>`、`<br>`、`<strong>`、`<em>`、`<a href>`（`<b>`/`<i>` 归一）；
 * 彻底剥离 `<script>`/`<style>`/`<iframe>`/`<object>`/`<embed>` 及其内容；
 * 其他标签解包保留安全文本；剥离一切 `on*`/`style`/`class`/`id` 属性并校验 `href`。
 */
export function sanitizeRichTextHtml(html: string, collector?: Set<string>): string {
  const normalized = html.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  const fragment = parseFragment(normalized) as unknown as HtmlNode;
  return sanitizeRichTextNode(fragment, {
    markdownInline: false,
    insideAnchor: false,
    collector,
  });
}

/**
 * 渲染受控轻富文本（支持极简 Markdown `**bold**` / `*italic*` / `[label](url)` + 空行分段 + 白名单 HTML）。
 */
export function renderRichTextHtml(raw: string, collector?: Set<string>): string {
  const normalized = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
  if (normalized === '') return '';
  if (/<p[\s>]/iu.test(normalized)) {
    const fragment = parseFragment(normalized) as unknown as HtmlNode;
    return sanitizeRichTextNode(fragment, {
      markdownInline: true,
      insideAnchor: false,
      collector,
    });
  }
  const paragraphs = normalized
    .split(/\n{2,}/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  return paragraphs
    .map((part) => {
      const fragment = parseFragment(part) as unknown as HtmlNode;
      const body = sanitizeRichTextNode(fragment, {
        markdownInline: true,
        insideAnchor: false,
        collector,
      });
      return body === '' ? '' : `<p>${body}</p>`;
    })
    .filter(Boolean)
    .join('');
}

function isInteractiveHtmlNode(node: HtmlNode): boolean {
  const tag = node.tagName?.toLowerCase();
  if (tag === 'a' || tag === 'button') return true;
  return (
    node.attrs?.some(
      (attribute) =>
        attribute.name.toLowerCase() === 'role' &&
        attribute.value.trim().toLowerCase() === 'button',
    ) ?? false
  );
}

export function hasNestedInteractiveNode(node: HtmlNode, insideInteractive = false): boolean {
  const interactive = isInteractiveHtmlNode(node);
  if (interactive && insideInteractive) return true;
  const nextInside = insideInteractive || interactive;
  for (const child of node.childNodes ?? []) {
    if (hasNestedInteractiveNode(child, nextInside)) return true;
  }
  if (node.content !== undefined && hasNestedInteractiveNode(node.content, nextInside)) {
    return true;
  }
  return false;
}

export function hasInteractiveElement(html: string): boolean {
  const fragment = parseFragment(html) as unknown as HtmlNode;
  const walk = (node: HtmlNode): boolean => {
    if (isInteractiveHtmlNode(node)) return true;
    return (node.childNodes ?? []).some(walk);
  };
  return walk(fragment);
}

interface LinkLoopSpan {
  readonly start: number;
  readonly end: number;
  readonly name: string;
  readonly body: string;
}

function extractLinkLoops(
  html: string,
):
  | { readonly ok: true; readonly masked: string; readonly loops: readonly LinkLoopSpan[] }
  | { readonly ok: false } {
  const tokenRe = /\{\{(#|\/)links\.([a-z0-9._-]+)\}\}/g;
  const loops: LinkLoopSpan[] = [];
  let current: {
    readonly name: string;
    readonly start: number;
    readonly bodyStart: number;
  } | null = null;
  for (const match of html.matchAll(tokenRe)) {
    const isClose = match[1] === '/';
    const name = match[2] ?? '';
    const start = match.index;
    const end = start + match[0].length;
    if (!isClose) {
      if (current !== null) return { ok: false };
      current = { name, start, bodyStart: end };
    } else {
      if (current === null || current.name !== name) return { ok: false };
      const body = html.slice(current.bodyStart, start);
      const stripped = body.replace(
        /\{\{(?:link\.(?:href|label|role)|(?:text|paragraphs|richtext)\.[a-z0-9._-]+|link\.[a-z0-9._-]+?(?:\.(?:label|href|role))?)\}\}/g,
        '',
      );
      if (stripped.includes('{{') || stripped.includes('}}')) return { ok: false };
      loops.push({ start: current.start, end, name, body });
      current = null;
    }
  }
  if (current !== null) return { ok: false };
  let masked = '';
  let cursor = 0;
  for (const loop of loops) {
    masked += html.slice(cursor, loop.start) + ' '.repeat(loop.end - loop.start);
    cursor = loop.end;
  }
  masked += html.slice(cursor);
  return { ok: true, masked, loops };
}

function hasVisibleContent(node: HtmlNode): boolean {
  if (node.nodeName === '#text') return (node.value ?? '').trim() !== '';
  if (node.tagName === 'img' || node.tagName === 'a') return true;
  return (node.childNodes ?? []).some(hasVisibleContent);
}

function stripUnsafeAttrControlChars(value: string): string {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0x7f || (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
      continue;
    }
    result += value[index]!;
  }
  return result;
}

function hasBalancedParens(value: string): boolean {
  let depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function escapeCssStringLiteral(value: string): string {
  let escaped = '';
  let index = 0;
  while (index < value.length) {
    const ch = value[index]!;
    const code = value.charCodeAt(index);
    if (ch === '\\') {
      escaped += '\\\\';
    } else if (ch === '"') {
      escaped += '\\"';
    } else if (ch === '{') {
      escaped += '\\7b ';
    } else if (ch === '}') {
      escaped += '\\7d ';
    } else if (ch === '\r') {
      if (value[index + 1] === '\n') index += 1;
      escaped += '\\a ';
    } else if (ch === '\n') {
      escaped += '\\a ';
    } else if (code <= 0x1f || code === 0x7f) {
      // 忽略其余不可见控制字符，防止注入声明终止符或坏字符。
    } else {
      escaped += ch;
    }
    index += 1;
  }
  return `"${escaped}"`;
}

const SAFE_PARAM_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u;
const CSS_UNSAFE_TOKEN_RE =
  /\b(?:url|image-set|-webkit-image-set|image|src|expression)\s*\(|@import|javascript\s*:/iu;

function formatSafeCssParamValue(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  const trimmed = value.trim();
  if (trimmed === '') return '""';
  if (
    trimmed.length <= 256 &&
    !hasControlChars(trimmed, false) &&
    !trimmed.includes(';') &&
    !trimmed.includes('{') &&
    !trimmed.includes('}') &&
    !trimmed.includes('\\') &&
    !trimmed.includes('"') &&
    !trimmed.includes("'") &&
    !trimmed.includes('/*') &&
    !trimmed.includes('*/') &&
    hasBalancedParens(trimmed) &&
    !CSS_UNSAFE_TOKEN_RE.test(trimmed)
  ) {
    return trimmed;
  }
  return escapeCssStringLiteral(value);
}

interface PreparedBlockParam {
  readonly attrName: string;
  readonly attrValue: string;
  readonly cssProp: string;
  readonly cssValue: string;
}

function prepareBlockParams(params: Params | undefined): readonly PreparedBlockParam[] {
  if (params === undefined) return [];
  const entries: PreparedBlockParam[] = [];
  const keys = Object.keys(params).sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  for (const key of keys) {
    if (!SAFE_PARAM_KEY_RE.test(key)) continue;
    const raw = params[key];
    if (
      typeof raw !== 'string' &&
      typeof raw !== 'boolean' &&
      !(typeof raw === 'number' && Number.isFinite(raw))
    ) {
      continue;
    }
    const attrValue =
      typeof raw === 'boolean'
        ? raw
          ? 'true'
          : 'false'
        : typeof raw === 'number'
          ? String(raw)
          : stripUnsafeAttrControlChars(raw);
    entries.push({
      attrName: `data-psb-param-${key.toLowerCase()}`,
      attrValue,
      cssProp: `--psb-param-${key}`,
      cssValue: formatSafeCssParamValue(raw),
    });
  }
  return entries;
}

const SRCSET_DESCRIPTOR_RE = /^(?:[1-9]\d*w|[1-9]\d*(?:\.\d+)?x)$/u;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/u;
const DEFAULT_PICTURE_SIZES = '(min-width: 767px) 50vw, 100vw';

function allowedItemAssetUrls(item: BlockRenderItem): Set<string> {
  return new Set<string>([
    item.image,
    ...(item.variants ?? []).map((variant) => variant.url),
    ...(item.fullImage === undefined ? [] : [item.fullImage]),
    ...(item.fullAvifImage === undefined ? [] : [item.fullAvifImage]),
  ]);
}

function validateSingleItemAssetUrl(rawUrl: string, item: BlockRenderItem): string | null {
  if (hasControlChars(rawUrl, false)) return null;
  const trimmed = rawUrl.trim();
  if (trimmed === '' || trimmed.startsWith('//') || /\s/u.test(trimmed)) return null;
  const stripped = stripControlAndWhitespace(trimmed);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(stripped)) return null;
  return allowedItemAssetUrls(item).has(trimmed) ? trimmed : null;
}

function parseAndValidateSrcset(
  rawSrcset: string,
  item: BlockRenderItem,
): readonly string[] | null {
  if (hasControlChars(rawSrcset, false)) return null;
  const allowedUrls = allowedItemAssetUrls(item);
  const validatedUrls: string[] = [];
  for (const segment of rawSrcset.split(',')) {
    const trimmed = segment.trim();
    if (trimmed === '') return null;
    const parts = trimmed.split(/\s+/u);
    if (parts.length === 0 || parts.length > 2) return null;
    const url = parts[0]!;
    if (url === '' || url.startsWith('//')) return null;
    const stripped = stripControlAndWhitespace(url);
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(stripped)) return null;
    if (!allowedUrls.has(url)) return null;
    if (parts.length === 2 && !SRCSET_DESCRIPTOR_RE.test(parts[1]!)) return null;
    validatedUrls.push(url);
  }
  return validatedUrls.length > 0 ? validatedUrls : null;
}

function formatFocalAxisPercent(axis: number): string {
  return `${String(Number((axis * 100).toFixed(2)))}%`;
}

export function prepareBlockMarkup(
  bundle: BlockBundle,
  options: {
    readonly instanceId: string;
    readonly adapted?: boolean;
    readonly items: readonly BlockRenderItem[];
    readonly params?: Params;
    readonly assetUrls?: Readonly<Record<string, string>>;
    readonly text?: Readonly<Record<string, string>>;
    readonly richTextKeys?: ReadonlySet<string> | readonly string[];
    readonly links?: Readonly<Record<string, string>>;
    readonly linkLists?: Readonly<Record<string, readonly BlockRenderLink[]>>;
    readonly headerPreset?: string;
    readonly lightbox?: boolean;
  },
): Result<PreparedBlockMarkup> {
  const invalid = (
    resource: string,
    reason: 'invalid-path' | 'sha256' | 'missing' | 'nested-interactive' = 'invalid-path',
  ): Result<never> => ({
    ok: false,
    diagnostics: [
      {
        code: 'block.resource_invalid',
        severity: 'error',
        params: { blockId: bundle.manifest.id, resource, reason },
        target: { kind: 'artifact', id: bundle.manifest.id },
      },
    ],
  });
  const richTextKeySet = new Set<string>(options.richTextKeys ?? []);
  const richTextLinks = new Set<string>();
  const deferredHtmlSlots: string[] = [];
  const collisionCorpus =
    bundle.html +
    '\n' +
    options.instanceId +
    '\n' +
    (options.headerPreset ?? '') +
    '\n' +
    JSON.stringify({
      text: options.text,
      items: options.items,
      links: options.links,
      linkLists: options.linkLists,
      params: options.params,
      assetUrls: options.assetUrls,
    });
  let slotPrefix = 'PSBHTMLSLOT';
  while (collisionCorpus.includes(slotPrefix)) {
    slotPrefix += 'X';
  }
  let itemImagePrefix = 'PSBITEMIMG';
  while (collisionCorpus.includes(itemImagePrefix)) {
    itemImagePrefix += 'X';
  }
  const stampDeferredInstanceAttr = (renderedHtml: string): string => {
    if (renderedHtml === '') return '';
    const fragment = parseFragment(renderedHtml) as unknown as HtmlNode;
    const stampNode = (node: HtmlNode): void => {
      if (node.tagName !== undefined && node.tagName.length > 0) {
        const attrs = (node.attrs ??= []);
        if (!attrs.some((attribute) => attribute.name === 'data-psb-instance')) {
          attrs.push({ name: 'data-psb-instance', value: options.instanceId });
        }
      }
      for (const child of node.childNodes ?? []) {
        stampNode(child);
      }
    };
    for (const child of fragment.childNodes ?? []) {
      stampNode(child);
    }
    return serialize(fragment as never);
  };
  const deferHtml = (renderedHtml: string): string => {
    if (renderedHtml === '') return '';
    const index = deferredHtmlSlots.length;
    deferredHtmlSlots.push(stampDeferredInstanceAttr(renderedHtml));
    return `${slotPrefix}_${index}_END`;
  };
  const extracted = extractLinkLoops(bundle.html);
  if (!extracted.ok) return invalid('index.html');
  const namedMarkers =
    /\{\{(?:(text|paragraphs|richtext)\.([a-z0-9._-]+)|link\.([a-z0-9._-]+?)(?:\.(label|href|role))?)\}\}/g;

  const renderNamedText = (kind: string, key: string): string => {
    const raw = options.text?.[key] ?? '';
    if (kind === 'richtext' || richTextKeySet.has(key)) {
      return deferHtml(renderRichTextHtml(raw, richTextLinks));
    }
    if (kind === 'paragraphs') return deferHtml(renderParagraphsHtml(raw));
    const normalized = raw.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    return escapeBlockText(normalized);
  };

  const resolveSingleLinkField = (key: string, field: string | undefined): string => {
    const first = options.linkLists?.[key]?.[0];
    if (field === 'label') return escapeBlockText(first?.label ?? '');
    if (field === 'role') return escapeBlockText(first?.role ?? '');
    return escapeBlockText(options.links?.[key] ?? first?.href ?? '');
  };

  const substituteNamed = (text: string): string =>
    text.replace(
      namedMarkers,
      (
        _marker,
        textKind: string | undefined,
        textKey: string | undefined,
        linkKey: string | undefined,
        linkField: string | undefined,
      ) => {
        if (textKind !== undefined && textKey !== undefined) {
          return renderNamedText(textKind, textKey);
        }
        if (linkKey !== undefined) {
          return resolveSingleLinkField(linkKey, linkField);
        }
        return '';
      },
    );

  const substituteLoopBody = (body: string, entry: BlockRenderLink): string =>
    body.replace(
      /\{\{(?:link\.(href|label|role)|(text|paragraphs|richtext)\.([a-z0-9._-]+)|link\.([a-z0-9._-]+?)(?:\.(label|href|role))?)\}\}/g,
      (
        _marker,
        loopField: string | undefined,
        textKind: string | undefined,
        textKey: string | undefined,
        linkKey: string | undefined,
        linkField: string | undefined,
      ) => {
        if (loopField === 'href') return escapeBlockText(entry.href);
        if (loopField === 'label') return escapeBlockText(entry.label);
        if (loopField === 'role') return escapeBlockText(entry.role ?? 'link');
        if (textKind !== undefined && textKey !== undefined) {
          return renderNamedText(textKind, textKey);
        }
        if (linkKey !== undefined) {
          return resolveSingleLinkField(linkKey, linkField);
        }
        return '';
      },
    );

  const substituteSlice = (startOffset: number, endOffset: number): string => {
    let output = '';
    let cursor = startOffset;
    for (const loop of extracted.loops) {
      if (loop.end <= startOffset || loop.start >= endOffset) continue;
      if (loop.start < startOffset || loop.end > endOffset) {
        throw new Error('Link loop crosses items boundary');
      }
      output += substituteNamed(bundle.html.slice(cursor, loop.start));
      const entries = options.linkLists?.[loop.name] ?? [];
      output += entries.map((entry) => substituteLoopBody(loop.body, entry)).join('');
      cursor = loop.end;
    }
    return output + substituteNamed(bundle.html.slice(cursor, endOffset));
  };
  // An escaped user value can contain literal braces. Parse markers from the template only.
  const markup = extracted.masked.replace(namedMarkers, (marker) => ' '.repeat(marker.length));
  const markers = markup.includes('{{') ? parseBlockContentMarkers(markup) : [];
  if (markers === null) return invalid('index.html');
  const content = (offset: number, length: number, itemIndex?: number): string => {
    let output = '';
    let cursor = offset;
    const endOffset = offset + length;
    for (const marker of markers) {
      if (marker.kind !== 'value' || marker.start < offset || marker.end > endOffset) continue;
      const index = marker.index ?? itemIndex;
      const item = index === undefined ? undefined : options.items[index];
      if (item === undefined || marker.field === undefined)
        throw new Error('Unresolved block marker');
      let value: string;
      switch (marker.field) {
        case 'counter':
          value = String(index! + 1).padStart(2, '0');
          break;
        case 'index':
          value = String(index! + 1);
          break;
        case 'width':
          value = item.width !== undefined ? String(item.width) : '';
          break;
        case 'height':
          value = item.height !== undefined ? String(item.height) : '';
          break;
        case 'caption':
          value = item.caption ?? assembleItemCaption(item);
          break;
        case 'exifLine':
          value =
            item.exifLine ??
            assembleItemExifLine(
              item.exif,
              cleanText(item.locationNameOverride) || cleanText(item.locationName),
              item.params,
            );
          break;
        case 'locationName':
          value = cleanText(item.locationNameOverride) || cleanText(item.locationName);
          break;
        case 'title':
          value = cleanText(item.titleOverride) || item.title;
          break;
        default:
          value = item[marker.field] ?? '';
          break;
      }
      const renderedValue =
        marker.field === 'image' && index !== undefined
          ? `${itemImagePrefix}_${String(index)}_END`
          : escapeBlockText(value);
      output += substituteSlice(cursor, marker.start) + renderedValue;
      cursor = marker.end;
    }
    return output + substituteSlice(cursor, endOffset);
  };
  let html: string;
  try {
    const start = markers.find((marker) => marker.kind === 'start');
    const end = markers.find((marker) => marker.kind === 'end');
    if (start !== undefined && end !== undefined) {
      html =
        content(0, start.start) +
        options.items
          .map((_item, index) => content(start.end, end.start - start.end, index))
          .join('') +
        content(end.end, bundle.html.length - end.end);
    } else html = content(0, bundle.html.length);
  } catch {
    return invalid('index.html', 'missing');
  }
  const adapted = options.adapted
    ? reinstanceBlock(html, bundle.css, options.instanceId, bundle.manifest.id)
    : adaptBlock({ ...bundle, html }, { instanceId: options.instanceId });
  if (!adapted.ok) return adapted;
  const hydratedHtml =
    deferredHtmlSlots.length === 0
      ? adapted.value.html
      : adapted.value.html.replace(
          new RegExp(`${slotPrefix}_(\\d+)_END`, 'g'),
          (_token, rawIndex: string) => deferredHtmlSlots[Number(rawIndex)] ?? '',
        );
  const mapped = options.assetUrls ?? {};
  const allowed = new Set(options.items.map((item) => item.image));
  const links = new Set([
    ...Object.values(options.links ?? {}),
    ...Object.values(options.linkLists ?? {}).flatMap((list) => list.map((entry) => entry.href)),
    ...options.items.flatMap((item) => item.href ?? []),
  ]);
  const usedUrls = new Set<string>();
  let failed = false;
  const rewriteUrl = (url: string): string => {
    if (url.startsWith('#')) return url;
    if (allowed.has(url)) {
      usedUrls.add(url);
      return url;
    }
    const target = mapped[url] ?? mapped[url.startsWith('./') ? url.slice(2) : url];
    if (target === undefined) {
      failed = true;
      return '';
    }
    usedUrls.add(target);
    return target;
  };
  const psbPrefix = `--${options.instanceId}-psb-`;
  const collectDeclaredCustomProps = (parsed: postcss.Root, target: Set<string>): void => {
    parsed.walkDecls((declaration) => {
      if (declaration.prop.startsWith('--')) {
        target.add(declaration.prop);
      }
    });
    parsed.walkAtRules('property', (rule) => {
      const prop = rule.params.trim();
      if (prop.startsWith('--')) {
        target.add(prop);
      }
    });
  };
  const rewriteCss = (css: string, declaredCustomProps: ReadonlySet<string>): string => {
    const parsed = postcss.parse(css, { from: undefined });
    const localDeclared = new Set(declaredCustomProps);
    collectDeclaredCustomProps(parsed, localDeclared);
    parsed.walkAtRules((rule) => {
      if (decodedAtRuleName(rule) === 'import') failed = true;
    });
    parsed.walkRules((rule) => {
      rule.selector = selectorParser((selectors) => {
        selectors.walkTags((tag) => {
          if (tag.value === 'main')
            tag.replaceWith(
              selectorParser.attribute({
                attribute: 'data-psb-content-main',
                raws: {},
                value: undefined,
              }),
            );
        });
      }).processSync(rule.selector);
    });
    parsed.walkDecls((declaration) => {
      if (declaration.value.includes('\\')) {
        const decodedValue = valueParser(decodeCssEscapes(declaration.value));
        decodedValue.walk((node) => {
          if (node.type !== 'function') return undefined;
          const fn = node.value.toLowerCase();
          if (['url', 'image-set', '-webkit-image-set', 'image', 'src'].includes(fn)) {
            failed = true;
            return false;
          }
          return undefined;
        });
      }
      const value = valueParser(declaration.value);
      value.walk((node) => {
        if (node.type === 'function' && node.value.toLowerCase() === 'var') {
          const property = node.nodes.find((child) => child.type === 'word');
          if (
            property?.type === 'word' &&
            property.value.startsWith(psbPrefix) &&
            !localDeclared.has(property.value)
          ) {
            property.value = `--psb-${property.value.slice(psbPrefix.length)}`;
          }
        }
        if (
          node.type === 'function' &&
          ['image-set', '-webkit-image-set', 'image', 'src'].includes(node.value.toLowerCase())
        ) {
          for (const child of node.nodes)
            if (child.type === 'string') child.value = rewriteUrl(child.value);
        }
        if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
        const token = node.nodes[0];
        if (
          token === undefined ||
          (token.type !== 'word' && token.type !== 'string') ||
          node.nodes.length !== 1
        ) {
          failed = true;
          return false;
        }
        token.value = rewriteUrl(token.value);
        return false;
      });
      declaration.value = valueParser.stringify(value.nodes);
    });
    return parsed.toResult().css;
  };
  const paramEntries = prepareBlockParams(options.params);
  const itemByImageUrl = new Map<string, BlockRenderItem>();
  for (const item of options.items) {
    if (!itemByImageUrl.has(item.image)) {
      itemByImageUrl.set(item.image, item);
    }
  }
  const itemImageExactRe = new RegExp(`^${itemImagePrefix}_(\\d+)_END$`);
  const itemImageTokenRe = new RegExp(`${itemImagePrefix}_(\\d+)_END`, 'g');
  const restoreItemImageTokens = (input: string): string =>
    input.includes(itemImagePrefix)
      ? input.replace(itemImageTokenRe, (_token, rawIndex: string) => {
          const matched = options.items[Number(rawIndex)];
          return matched?.image ?? '';
        })
      : input;
  const fragment = parseFragment(hydratedHtml);
  if (hasNestedInteractiveNode(fragment)) {
    return invalid('index.html', 'nested-interactive');
  }
  const hashes = new Set<string>();
  const declaredCustomProps = new Set<string>();
  const preloadCandidates: BlockImagePreloadCandidate[] = [];
  const pictureUpgradeByImg = new WeakMap<
    HtmlNode,
    { readonly srcset: string; readonly sizes: string }
  >();
  const walk = (node: HtmlNode): void => {
    if (
      node.nodeName === '#text' &&
      typeof node.value === 'string' &&
      node.value.includes(itemImagePrefix)
    ) {
      node.value = restoreItemImageTokens(node.value);
    }
    if (node.tagName === 'main') {
      node.tagName = 'div';
      node.nodeName = 'div';
      (node.attrs ??= []).push({ name: 'data-psb-content-main', value: '' });
    }
    if (
      [
        'iframe',
        'object',
        'embed',
        'base',
        'link',
        'meta',
        'form',
        'script',
        'style',
        'set',
        'animate',
        'animatetransform',
        'animatemotion',
        'mpath',
      ].includes((node.tagName ?? '').toLowerCase())
    )
      failed = true;
    const nodeAttrs = node.attrs;
    if (
      paramEntries.length > 0 &&
      nodeAttrs !== undefined &&
      nodeAttrs.some(
        (attribute) => attribute.name === 'data-psb-root' && attribute.value === options.instanceId,
      )
    ) {
      for (const entry of paramEntries) {
        const existingAttr = nodeAttrs.find((attribute) => attribute.name === entry.attrName);
        if (existingAttr === undefined) {
          nodeAttrs.push({ name: entry.attrName, value: entry.attrValue });
        } else {
          existingAttr.value = entry.attrValue;
        }
      }
      const paramStyleDecls = paramEntries
        .map((entry) => `${entry.cssProp}:${entry.cssValue}`)
        .join(';');
      const styleAttr = nodeAttrs.find((attribute) => attribute.name === 'style');
      if (styleAttr === undefined) {
        nodeAttrs.push({ name: 'style', value: paramStyleDecls });
      } else {
        const trimmedStyle = styleAttr.value.trim().replace(/;+$/u, '');
        styleAttr.value =
          trimmedStyle === '' ? paramStyleDecls : `${trimmedStyle};${paramStyleDecls}`;
      }
    }
    let exactMatchedItem: BlockRenderItem | undefined;
    for (const attribute of node.attrs ?? []) {
      if (node.tagName === 'img' && attribute.name === 'src') {
        const exactMatch = itemImageExactRe.exec(attribute.value);
        if (exactMatch !== null) {
          const matched = options.items[Number(exactMatch[1])];
          if (matched !== undefined) {
            exactMatchedItem = matched;
            attribute.value = matched.image;
          } else {
            attribute.value = '';
          }
        } else if (attribute.value.includes(itemImagePrefix)) {
          attribute.value = restoreItemImageTokens(attribute.value);
        }
      } else if (attribute.value.includes(itemImagePrefix)) {
        attribute.value = restoreItemImageTokens(attribute.value);
      }
      const attrFullName =
        attribute.prefix !== undefined && attribute.prefix !== ''
          ? `${attribute.prefix}:${attribute.name}`.toLowerCase()
          : attribute.name.toLowerCase();
      if (
        attrFullName.startsWith('on') ||
        ['srcdoc', 'srcset', 'imagesrcset', 'action', 'formaction'].includes(attrFullName)
      )
        failed = true;
      if (['src', 'poster'].includes(attrFullName)) attribute.value = rewriteUrl(attribute.value);
      if (attrFullName === 'href' || attrFullName === 'xlink:href') {
        if (attribute.value === '' && node.tagName === 'a' && attrFullName === 'href') {
          attribute.name = 'data-psb-no-link';
        } else if (!attribute.value.startsWith('#')) {
          const stripped = stripControlAndWhitespace(attribute.value);
          if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(stripped)) {
            const allowStaticExternalAnchor =
              node.tagName === 'a' && attrFullName === 'href' && isSafeExternalUrl(attribute.value);
            if (
              !isSafeExternalUrl(attribute.value) ||
              (!allowStaticExternalAnchor &&
                !links.has(attribute.value) &&
                !richTextLinks.has(attribute.value))
            ) {
              failed = true;
            }
          } else if (!links.has(attribute.value) && !richTextLinks.has(attribute.value)) {
            attribute.value = rewriteUrl(attribute.value);
          }
        }
      }
    }
    if (node.tagName === 'img') {
      const srcAttr = node.attrs?.find((attribute) => attribute.name === 'src');
      const matchedItem =
        exactMatchedItem ?? (srcAttr === undefined ? undefined : itemByImageUrl.get(srcAttr.value));
      if (matchedItem !== undefined) {
        const attrs = (node.attrs ??= []);
        if (
          matchedItem.width !== undefined &&
          Number.isInteger(matchedItem.width) &&
          matchedItem.width > 0 &&
          !attrs.some((attribute) => attribute.name === 'width')
        ) {
          attrs.push({ name: 'width', value: String(matchedItem.width) });
        }
        if (
          matchedItem.height !== undefined &&
          Number.isInteger(matchedItem.height) &&
          matchedItem.height > 0 &&
          !attrs.some((attribute) => attribute.name === 'height')
        ) {
          attrs.push({ name: 'height', value: String(matchedItem.height) });
        }
        let validatedFallbackSrcset: string | undefined;
        if (matchedItem.srcset !== undefined && matchedItem.srcset.trim() !== '') {
          const validatedUrls = parseAndValidateSrcset(matchedItem.srcset, matchedItem);
          if (validatedUrls === null) {
            failed = true;
          } else {
            validatedFallbackSrcset = matchedItem.srcset;
            for (const url of validatedUrls) {
              usedUrls.add(url);
            }
            attrs.push({ name: 'srcset', value: matchedItem.srcset });
            if (
              matchedItem.sizes !== undefined &&
              matchedItem.sizes.trim() !== '' &&
              !attrs.some((attribute) => attribute.name === 'sizes')
            ) {
              attrs.push({ name: 'sizes', value: matchedItem.sizes });
            }
          }
        }

        const existingSizes =
          attrs.find((attribute) => attribute.name === 'sizes')?.value.trim() ?? '';
        const effectiveSizes =
          existingSizes !== ''
            ? existingSizes
            : matchedItem.sizes !== undefined && matchedItem.sizes.trim() !== ''
              ? matchedItem.sizes.trim()
              : DEFAULT_PICTURE_SIZES;

        const avifVariants = [...(matchedItem.variants ?? [])]
          .filter((variant) => variant.format === 'avif')
          .sort((left, right) => left.w - right.w);
        let validatedAvifSrcset: string | undefined;
        if (avifVariants.length > 0) {
          const candidateAvifSrcset = avifVariants
            .map((variant) => `${variant.url} ${String(variant.w)}w`)
            .join(', ');
          const validatedAvifUrls = parseAndValidateSrcset(candidateAvifSrcset, matchedItem);
          if (validatedAvifUrls === null) {
            failed = true;
          } else {
            validatedAvifSrcset = candidateAvifSrcset;
            for (const url of validatedAvifUrls) {
              usedUrls.add(url);
            }
            pictureUpgradeByImg.set(node, {
              srcset: candidateAvifSrcset,
              sizes: effectiveSizes,
            });
          }
        }

        const fallbackVariants = [...(matchedItem.variants ?? [])]
          .filter((variant) => variant.format !== 'avif')
          .sort((left, right) => left.w - right.w);
        const rawLoading =
          attrs
            .find((attribute) => attribute.name.toLowerCase() === 'loading')
            ?.value.trim()
            .toLowerCase() ?? '';
        const loadingMode: BlockImagePreloadCandidate['loading'] =
          rawLoading === 'eager' ? 'eager' : rawLoading === 'lazy' ? 'lazy' : 'auto';
        if (validatedAvifSrcset !== undefined) {
          preloadCandidates.push({
            type: 'image/avif',
            imagesrcset: validatedAvifSrcset,
            imagesizes: effectiveSizes,
            loading: loadingMode,
          });
        } else {
          const fallbackSrcsetForPreload =
            validatedFallbackSrcset ??
            (fallbackVariants.length > 0
              ? fallbackVariants.map((variant) => `${variant.url} ${String(variant.w)}w`).join(', ')
              : matchedItem.width !== undefined &&
                  Number.isInteger(matchedItem.width) &&
                  matchedItem.width > 0
                ? `${matchedItem.image} ${String(matchedItem.width)}w`
                : matchedItem.image);
          const primaryFormat =
            fallbackVariants[0]?.format ??
            (/\.(?:jpe?g)$/iu.test(matchedItem.image) ? 'jpeg' : 'webp');
          preloadCandidates.push({
            type: primaryFormat === 'jpeg' ? 'image/jpeg' : 'image/webp',
            imagesrcset: fallbackSrcsetForPreload,
            imagesizes: effectiveSizes,
            loading: loadingMode,
          });
        }

        // Focal point object-position & 2-color soft ambient gradient
        const extraImgStyleDecls: string[] = [];
        if (matchedItem.focalPoint !== undefined && !isDefaultFocalPoint(matchedItem.focalPoint)) {
          const fp = normalizeFocalPoint(matchedItem.focalPoint);
          extraImgStyleDecls.push(
            `object-position:${formatFocalAxisPercent(fp.x)} ${formatFocalAxisPercent(fp.y)}`,
          );
        }
        if (matchedItem.ambientColors !== undefined) {
          const rawTop = matchedItem.ambientColors.top.trim();
          const rawBottom = matchedItem.ambientColors.bottom.trim();
          if (HEX_COLOR_RE.test(rawTop) && HEX_COLOR_RE.test(rawBottom)) {
            const top = rawTop.toLowerCase();
            const bottom = rawBottom.toLowerCase();
            extraImgStyleDecls.push(
              `background-image:linear-gradient(180deg,${top} 0%,${bottom} 100%)`,
              `background-color:${top}`,
            );
            if (!attrs.some((attribute) => attribute.name === 'data-psb-ambient')) {
              attrs.push({ name: 'data-psb-ambient', value: '1' });
            }
          }
        }
        if (extraImgStyleDecls.length > 0) {
          const joined = extraImgStyleDecls.join(';');
          const styleAttr = attrs.find((attribute) => attribute.name === 'style');
          if (styleAttr === undefined) {
            attrs.push({ name: 'style', value: joined });
          } else {
            const trimmedStyle = styleAttr.value.trim().replace(/;+$/u, '');
            styleAttr.value = trimmedStyle === '' ? joined : `${trimmedStyle};${joined}`;
          }
        }

        // Lightbox HD metadata attributes (emitted on-demand when block enables lightbox)
        if (options.lightbox === true) {
          const rawLbSrc =
            matchedItem.fullImage ?? fallbackVariants.at(-1)?.url ?? matchedItem.image;
          const validLbSrc = validateSingleItemAssetUrl(rawLbSrc, matchedItem);
          if (validLbSrc === null) {
            failed = true;
          } else {
            usedUrls.add(validLbSrc);
            if (!attrs.some((attribute) => attribute.name === 'data-psb-lb-src')) {
              attrs.push({ name: 'data-psb-lb-src', value: validLbSrc });
            }
          }
          const rawLbAvif = matchedItem.fullAvifImage ?? avifVariants.at(-1)?.url;
          if (rawLbAvif !== undefined) {
            const validLbAvif = validateSingleItemAssetUrl(rawLbAvif, matchedItem);
            if (validLbAvif === null) {
              failed = true;
            } else {
              usedUrls.add(validLbAvif);
              if (!attrs.some((attribute) => attribute.name === 'data-psb-lb-avif')) {
                attrs.push({ name: 'data-psb-lb-avif', value: validLbAvif });
              }
            }
          }
          const lbCaption = stripUnsafeAttrControlChars(
            (matchedItem.caption ?? assembleItemCaption(matchedItem)).trim(),
          );
          if (
            lbCaption !== '' &&
            !attrs.some((attribute) => attribute.name === 'data-psb-lb-caption')
          ) {
            attrs.push({ name: 'data-psb-lb-caption', value: lbCaption });
          }
          const lbExif = stripUnsafeAttrControlChars(
            (
              matchedItem.exifLine ??
              assembleItemExifLine(
                matchedItem.exif,
                cleanText(matchedItem.locationNameOverride) || cleanText(matchedItem.locationName),
                matchedItem.params,
              )
            ).trim(),
          );
          if (lbExif !== '' && !attrs.some((attribute) => attribute.name === 'data-psb-lb-exif')) {
            attrs.push({ name: 'data-psb-lb-exif', value: lbExif });
          }
          const rawLbHref = matchedItem.href?.trim() ?? '';
          if (rawLbHref !== '' && links.has(rawLbHref)) {
            const strippedHref = stripControlAndWhitespace(rawLbHref);
            const unsafeScheme =
              /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(strippedHref) && !isSafeExternalUrl(rawLbHref);
            if (
              !hasControlChars(rawLbHref, false) &&
              !strippedHref.startsWith('//') &&
              !unsafeScheme &&
              !attrs.some((attribute) => attribute.name === 'data-psb-lb-href')
            ) {
              attrs.push({ name: 'data-psb-lb-href', value: rawLbHref });
            }
          }
          if (
            typeof matchedItem.seriesFrameCount === 'number' &&
            matchedItem.seriesFrameCount > 1 &&
            !attrs.some((attribute) => attribute.name === 'data-psb-lb-series-count')
          ) {
            attrs.push({
              name: 'data-psb-lb-series-count',
              value: String(matchedItem.seriesFrameCount),
            });
          }
        }
      }
    }
    for (const attribute of node.attrs ?? []) {
      if (attribute.name === 'style') {
        const value = rewriteCss('a{' + attribute.value + '}', declaredCustomProps);
        attribute.value = value.slice(value.indexOf('{') + 1, value.lastIndexOf('}'));
        hashes.add(
          "'sha256-" + createHash('sha256').update(attribute.value).digest('base64') + "'",
        );
      }
    }
    if (node.tagName === 'a') {
      const hrefAttr = node.attrs?.find((attribute) => attribute.name === 'href');
      if (hrefAttr !== undefined && /^https?:\/\//i.test(hrefAttr.value)) {
        const attrs = (node.attrs ??= []);
        if (!attrs.some((attribute) => attribute.name === 'target')) {
          attrs.push({ name: 'target', value: '_blank' });
        }
        const relAttr = attrs.find((attribute) => attribute.name === 'rel');
        const tokens = new Set(
          (relAttr?.value ?? '')
            .split(/\s+/u)
            .map((token) => token.trim().toLowerCase())
            .filter(Boolean),
        );
        tokens.add('noopener');
        tokens.add('noreferrer');
        const nextRel = [...tokens].join(' ');
        if (relAttr === undefined) attrs.push({ name: 'rel', value: nextRel });
        else relAttr.value = nextRel;
      }
    }
    if (node.childNodes !== undefined) {
      const kept: HtmlNode[] = [];
      const parentIsPicture = node.tagName?.toLowerCase() === 'picture';
      for (const child of node.childNodes) {
        walk(child);
        const omitIndex =
          child.attrs?.findIndex((attribute) => attribute.name === 'data-psb-omit-empty') ?? -1;
        if (omitIndex !== -1) {
          if (!hasVisibleContent(child)) continue;
          child.attrs?.splice(omitIndex, 1);
        }
        const upgrade = !parentIsPicture ? pictureUpgradeByImg.get(child) : undefined;
        if (upgrade !== undefined) {
          const ns = child.namespaceURI ?? 'http://www.w3.org/1999/xhtml';
          const instAttr = child.attrs?.find((attribute) => attribute.name === 'data-psb-instance');
          const sourceNode: HtmlNode = {
            nodeName: 'source',
            tagName: 'source',
            namespaceURI: ns,
            attrs: [
              ...(instAttr === undefined
                ? []
                : [{ name: 'data-psb-instance', value: instAttr.value }]),
              { name: 'type', value: 'image/avif' },
              { name: 'srcset', value: upgrade.srcset },
              ...(upgrade.sizes !== '' ? [{ name: 'sizes', value: upgrade.sizes }] : []),
            ],
            childNodes: [],
          };
          const pictureNode: HtmlNode = {
            nodeName: 'picture',
            tagName: 'picture',
            namespaceURI: ns,
            attrs: [
              ...(instAttr === undefined
                ? []
                : [{ name: 'data-psb-instance', value: instAttr.value }]),
              { name: 'data-psb-picture', value: '1' },
            ],
            childNodes: [sourceNode, child],
            parentNode: node,
          };
          sourceNode.parentNode = pictureNode;
          child.parentNode = pictureNode;
          kept.push(pictureNode);
        } else {
          kept.push(child);
        }
      }
      node.childNodes = kept;
    }
    if (node.content !== undefined) {
      walk(node.content);
    }
  };
  let css: string;
  try {
    const parsedAdaptedCss = postcss.parse(adapted.value.css, { from: undefined });
    collectDeclaredCustomProps(parsedAdaptedCss, declaredCustomProps);
    css = rewriteCss(adapted.value.css, declaredCustomProps);
    walk(fragment);
  } catch {
    return invalid('style.css');
  }
  if (failed) return invalid('local-resources');

  let lockupHtml = '';
  if (!bundle.html.includes('data-psb-lockup')) {
    const presetCandidate =
      typeof options.headerPreset === 'string' && options.headerPreset !== ''
        ? options.headerPreset
        : typeof options.params?.['headerPreset'] === 'string' &&
            options.params['headerPreset'] !== ''
          ? options.params['headerPreset']
          : bundle.variant.header?.defaultPreset;
    const headerField = (key: string): string | undefined => {
      const p = options.params?.[key];
      if (typeof p === 'string' && p.trim() !== '') return p;
      const t = options.text?.[key];
      return typeof t === 'string' && t.trim() !== '' ? t : undefined;
    };
    lockupHtml = renderHeadingLockupHtml(presetCandidate, {
      headerTitle: headerField('headerTitle'),
      headerKicker: headerField('headerKicker'),
      headerSub: headerField('headerSub'),
      headerNum: headerField('headerNum'),
      headerMeta: headerField('headerMeta'),
    });
  }

  return {
    ok: true,
    value: {
      html: `${lockupHtml}${serialize(fragment)}`,
      css,
      usedUrls: [...usedUrls],
      styleHashes: [...hashes],
      preloadCandidates,
    },
  };
}
