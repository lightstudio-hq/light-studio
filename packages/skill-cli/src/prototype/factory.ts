/**
 * 同源交互原型沙盒与四步转正工厂（ADR-0113 / Track 2B）。
 *
 * 1. `initPrototype`：创建 `.studio/ai-prototypes/<protoId>/` 骨架并确保 `.gitignore` 包含 `.studio/`；
 * 2. `checkPrototype`：四维静态与可选视觉审计（HTML / CSS / script.mjs / VisualCaptureProvider）生成红黄绿灯报告；
 * 3. `autoFixPrototype`：仅执行确定性无损修复（去 BOM / 尾随空格 / 空注释 / 安全令牌兜底 / 元数据对齐）；
 * 4. `promotePrototype`：四步转正工厂（审计 -> 抽契约建 `block.json` -> 双底色 640px 缩略图 -> 按安全档位入箱或落盘提交）；
 * 5. `cloneBlockToPrototype`：从官方或项目已有板块复制 HTML/CSS/JS 与示例数据到原型沙盒用于二次定制。
 */

import { lstat, rmdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  BlockSlugSchema,
  ExactVersionSchema,
  PageV2Schema,
  isSafeExternalUrl,
  type Binding,
  type BlockInstance,
  type Diagnostic,
  type PageKind,
  type PageV2,
} from '@psb/core-schema';
import {
  blocksDirPath,
  deletePrototype,
  isPathWithinRoot,
  isProjectRoot,
  isValidPrototypeId,
  listPrototypes,
  projectBlockDirPath,
  readAiPolicy,
  readPageDocument,
  readPageDocuments,
  readProjectDocument,
  readPrototype,
  writeFrontMatter,
  writePrototypeFiles,
  writeTextAtomic,
  type PrototypeFileName,
  type PrototypeManifest,
  type PrototypeTargetPageKind,
  type PrototypeWorkspace,
} from '@psb/project-io';
import {
  buildThemeTokensSnapshot,
  computeFileSha256,
  computeManifestDigest,
  decodeCssEscapes,
  inspectCssScope,
  loadBlock,
  loadProjectBlock,
  loadStyleFamily,
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  scanPrototypeHtmlTags,
  validateCustomBlockScript,
  validateRelativePath,
  type BlockInput,
  type BlockManifest,
  type ParamsNode,
  type ResourceSource,
} from '@psb/templates';

import { collectOfficialBlockIds, createNodeResourceSource } from '../block-source.js';
import {
  cliSourceWriteGate,
  commitChanges,
  createDiskRollbackTracker,
  ioFailureOf,
  pendingHistoryGate,
} from '../commands/content-shared.js';
import {
  diagnosticsError,
  preconditionError,
  schemaError,
  usageError,
  type CliFailure,
} from '../errors.js';
import { withWriteLock } from '../lock.js';
import {
  stageProposal,
  validateProposalOverlay,
  writeStagedBlockFilesToDisk,
} from '../proposal-engine.js';
import type { KernelDeps } from '../types.js';
import { resolveVisualCaptureProvider } from '../visual-audit/capture.js';
import { buildThumbViewportSpec, evaluateVisualAudit } from '../visual-audit/metrics.js';
import { STANDARD_AUDIT_VIEWPORTS, type VisualCaptureProvider } from '../visual-audit/types.js';
import type {
  PrototypeAuditIssue,
  PrototypeCheckReport,
  PrototypeCheckVerdict,
  PrototypeCloneBlockInput,
  PrototypeCloneBlockResult,
  PrototypeInitInput,
  PrototypePromoteInput,
  PrototypePromoteResult,
  PrototypeVisualAuditInfo,
  StagedBlockFilesPayload,
} from './types.js';

const VALID_PAGE_KINDS = new Set<PrototypeTargetPageKind>([
  'home',
  'gallery',
  'about',
  'detail-preset',
  'custom',
]);

const FORBIDDEN_HTML_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'base',
  'link',
  'meta',
  'form',
  'template',
  'set',
  'animate',
  'animatetransform',
  'animatemotion',
  'mpath',
]);

const FORBIDDEN_HTML_ATTRS = new Set(['srcdoc', 'srcset', 'imagesrcset', 'action', 'formaction']);

const COLOR_LITERAL_RE =
  /(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgba?|hsla?)\s*\()/iu;

const STARTER_FRAGMENT_HTML = `<section class="psb-proto-card" data-slot="root">
  <header class="psb-proto-head">
    <h2 class="psb-proto-title" data-slot="heading">{{text.heading}}</h2>
    <p class="psb-proto-subtitle" data-slot="subtitle">{{text.subtitle}}</p>
  </header>
  <div class="psb-proto-grid" data-slot="gallery">
    {{#items}}
    <figure class="psb-proto-frame">
      <img src="{{item.image}}" alt="{{item.alt}}" loading="lazy" />
      <figcaption class="psb-proto-caption">{{item.caption}}</figcaption>
    </figure>
    {{/items}}
  </div>
</section>
`;

const STARTER_STYLE_CSS = `.psb-proto-card {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  padding: clamp(1.5rem, 4vw, 3rem);
  background: var(--psb-bg-alt, #181c24);
  color: var(--psb-ink, #f3f5f8);
  border: 1px solid var(--psb-line, rgba(255, 255, 255, 0.12));
  border-radius: var(--psb-radius-card, 10px);
  font-family: var(--psb-font-body, system-ui, sans-serif);
}

.psb-proto-head {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.psb-proto-title {
  margin: 0;
  font-family: var(--psb-font-display, system-ui, sans-serif);
  font-size: calc(1.5rem * var(--psb-scale-mul, 1));
  color: var(--psb-ink, #f3f5f8);
}

.psb-proto-subtitle {
  margin: 0;
  color: var(--psb-muted, #98a2b3);
  font-size: 0.95rem;
}

.psb-proto-subtitle:empty,
.psb-proto-caption:empty,
.psb-proto-grid:empty {
  display: none;
}

.psb-proto-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 1rem;
}

.psb-proto-frame {
  margin: 0;
  border-radius: var(--psb-radius-inner, 6px);
  overflow: hidden;
  border: 1px solid var(--psb-line, rgba(255, 255, 255, 0.12));
  background: var(--psb-bg, #12151b);
  transition: transform 0.25s var(--psb-ease-editorial, ease);
}

.psb-proto-frame:hover {
  transform: translateY(-2px);
}

.psb-proto-frame img {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  object-fit: cover;
}

.psb-proto-caption {
  padding: 0.6rem 0.8rem;
  font-size: 0.85rem;
  color: var(--psb-muted, #98a2b3);
}

@media (prefers-reduced-motion: reduce) {
  .psb-proto-frame {
    transition: none;
  }
  .psb-proto-frame:hover {
    transform: none;
  }
}
`;

const STARTER_SCRIPT_MJS = `export function init({ root, reducedMotion, signal }) {
  if (!root || reducedMotion) {
    if (root) {
      root.dataset.motionState = 'static';
    }
    return;
  }
  root.dataset.motionState = 'interactive';
  const cardItems = root.querySelectorAll('.psb-proto-frame');
  for (const cardItem of cardItems) {
    cardItem.addEventListener(
      'pointerenter',
      () => {
        cardItem.dataset.active = 'true';
      },
      { signal },
    );
    cardItem.addEventListener(
      'pointerleave',
      () => {
        delete cardItem.dataset.active;
      },
      { signal },
    );
  }
}
`;

function buildStarterDataJson(title: string): string {
  return `${JSON.stringify(
    {
      text: {
        heading: title,
        subtitle: 'Interactive gallery prototype',
      },
      params: {
        columns: 3,
      },
    },
    null,
    2,
  )}\n`;
}

export type PrototypeFactoryResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CliFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function normalizeTextLines(text: string): string {
  const withoutBom = stripBom(text).replace(/\r\n?/gu, '\n');
  return withoutBom
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/gu, ''))
    .join('\n');
}

function stripControlAndWhitespace(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f && !/\s/u.test(ch)) {
      out += ch;
    }
  }
  return out;
}

function hasForbiddenHtmlUrl(raw: string, allowSafeExternal: boolean): boolean {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.startsWith('#') || /^\{\{[^}]+\}\}$/u.test(trimmed)) {
    return false;
  }
  const compact = stripControlAndWhitespace(trimmed);
  if (compact.startsWith('//')) {
    return true;
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/u.exec(compact);
  if (scheme === null) {
    return false;
  }
  if (allowSafeExternal && isSafeExternalUrl(trimmed)) {
    return false;
  }
  return true;
}

function isAllowedCssUrlValue(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed === '' || trimmed.startsWith('#');
}

function hasExternalCssUrl(value: string): boolean {
  const decoded = decodeCssEscapes(value);
  const fnRe = /(?:url|image-set|-webkit-image-set|image|src)\s*\(([^)]*)\)/giu;
  for (const match of decoded.matchAll(fnRe)) {
    const inner = (match[1] ?? '').trim();
    if (inner === '') continue;
    const stripped = inner.replace(/^["']|["']$/gu, '').trim();
    if (!isAllowedCssUrlValue(stripped)) {
      return true;
    }
  }
  return false;
}

function hasHardcodedColorOutsideTokenFallback(value: string): boolean {
  if (!COLOR_LITERAL_RE.test(value)) {
    return false;
  }
  // 去掉 var(--psb-*, fallback) 包裹后的剩余部分再检查字面色值
  let remaining = value;
  const varPsbRe = /var\(\s*--psb-[a-z0-9_-]+\s*(?:,[^()]+(?:\([^()]*\)[^()]*)?)?\)/giu;
  while (varPsbRe.test(remaining)) {
    remaining = remaining.replace(varPsbRe, '');
  }
  return COLOR_LITERAL_RE.test(remaining);
}

function scanCssDeclarations(css: string): readonly {
  readonly prop: string;
  readonly value: string;
  readonly line: number;
  readonly column: number;
}[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, ' '));
  const results: Array<{
    readonly prop: string;
    readonly value: string;
    readonly line: number;
    readonly column: number;
  }> = [];
  const declRe = /([a-zA-Z_-][a-zA-Z0-9_-]*)\s*:\s*([^;{}]+)(?:;|\})/gu;
  for (const match of stripped.matchAll(declRe)) {
    const prop = (match[1] ?? '').trim();
    const value = (match[2] ?? '').trim();
    const before = stripped.slice(0, match.index ?? 0);
    const lines = before.split('\n');
    const line = lines.length;
    const column = (lines[lines.length - 1]?.length ?? 0) + 1;
    if (prop !== '' && !prop.startsWith('http') && !prop.startsWith('https')) {
      results.push({ prop, value, line, column });
    }
  }
  return results;
}

function normalizeToBlockSlug(candidate: string): string {
  const normalized = candidate
    .trim()
    .toLowerCase()
    .replace(/_/gu, '-')
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return normalized;
}

function localizedText(value: string): Record<string, string> {
  return {
    'zh-CN': value,
    'zh-TW': value,
    en: value,
    ja: value,
  };
}

function inferInputsAndParams(
  html: string,
  dataJsonText: string | undefined,
): {
  readonly inputs: BlockInput[];
  readonly paramsSchema?: ParamsNode;
  readonly defaultParams: Record<string, string | number | boolean | null>;
  readonly sampleText: Record<string, string>;
} {
  const inputMap = new Map<string, BlockInput>();
  const ensureInput = (input: BlockInput): void => {
    if (!inputMap.has(input.name)) {
      inputMap.set(input.name, input);
    }
  };

  for (const match of html.matchAll(
    /\{\{(text|paragraphs|richtext)\.([a-z0-9][a-z0-9_-]*)\}\}/gu,
  )) {
    const kind = match[1];
    const name = match[2];
    if (name !== undefined && BlockSlugSchema.safeParse(name).success) {
      ensureInput({
        name,
        type: 'text',
        required: false,
        role: 'content',
        localizable: true,
        ...(kind === 'richtext' ? { richText: true } : {}),
      });
    }
  }

  for (const match of html.matchAll(/\{\{#links\.([a-z0-9][a-z0-9_-]*)\}\}/gu)) {
    const name = match[1];
    if (name !== undefined && BlockSlugSchema.safeParse(name).success) {
      ensureInput({
        name,
        type: 'links',
        required: false,
        role: 'content',
        localizable: true,
      });
    }
  }

  for (const match of html.matchAll(
    /\{\{link\.([a-z0-9][a-z0-9_-]*)(?:\.(?:label|href|role))?\}\}/gu,
  )) {
    const name = match[1];
    if (
      name !== undefined &&
      name !== 'label' &&
      name !== 'href' &&
      name !== 'role' &&
      BlockSlugSchema.safeParse(name).success
    ) {
      ensureInput({
        name,
        type: 'links',
        required: false,
        role: 'content',
        localizable: true,
      });
    }
  }

  if (html.includes('{{#items}}') || /\{\{item\.(?:\d+\.)?[a-zA-Z]+\}\}/u.test(html)) {
    ensureInput({
      name: 'items',
      type: 'works',
      required: false,
      role: 'content',
      localizable: true,
      expand: 'cover',
    });
  }

  const sampleText: Record<string, string> = {};
  const defaultParams: Record<string, string | number | boolean | null> = {};
  const paramProps: Record<string, ParamsNode> = {};

  if (dataJsonText !== undefined && dataJsonText.trim() !== '') {
    try {
      const parsed = JSON.parse(stripBom(dataJsonText)) as unknown;
      if (isRecord(parsed)) {
        if (isRecord(parsed['text'])) {
          for (const [k, v] of Object.entries(parsed['text'])) {
            if (typeof v === 'string' && BlockSlugSchema.safeParse(k).success) {
              sampleText[k] = v;
              ensureInput({
                name: k,
                type: 'text',
                required: false,
                role: 'content',
                localizable: true,
              });
            }
          }
        }
        const rawParams = isRecord(parsed['params'])
          ? parsed['params']
          : isRecord(parsed['defaultParams'])
            ? parsed['defaultParams']
            : null;
        if (rawParams !== null) {
          for (const [key, val] of Object.entries(rawParams)) {
            if (!BlockSlugSchema.safeParse(key).success) {
              continue;
            }
            if (typeof val === 'boolean') {
              defaultParams[key] = val;
              paramProps[key] = { type: 'boolean', default: val };
            } else if (typeof val === 'number' && Number.isFinite(val)) {
              defaultParams[key] = val;
              paramProps[key] = Number.isInteger(val)
                ? { type: 'integer', default: val }
                : { type: 'number', default: val };
            } else if (typeof val === 'string') {
              defaultParams[key] = val;
              paramProps[key] = { type: 'string', default: val };
            }
          }
        }
      }
    } catch {
      // ignore invalid optional data.json here; checkPrototype reports it.
    }
  }

  const paramsSchema: ParamsNode | undefined =
    Object.keys(paramProps).length > 0
      ? {
          type: 'object',
          properties: paramProps,
          additionalProperties: false,
          default: defaultParams,
        }
      : undefined;

  return {
    inputs: [...inputMap.values()],
    ...(paramsSchema === undefined ? {} : { paramsSchema }),
    defaultParams,
    sampleText,
  };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const TONE_PALETTE_OVERRIDES: Record<'dark' | 'light', Readonly<Record<string, string>>> = {
  dark: {
    '--psb-bg': '#12151b',
    '--psb-bg-alt': '#181c24',
    '--psb-ink': '#f3f5f8',
    '--psb-muted': '#98a2b3',
    '--psb-line': 'rgba(255, 255, 255, 0.12)',
    '--psb-accent': '#d9b97a',
    '--psb-accent-ink': '#161411',
  },
  light: {
    '--psb-bg': '#faf9f6',
    '--psb-bg-alt': '#ffffff',
    '--psb-ink': '#18181b',
    '--psb-muted': '#52525b',
    '--psb-line': 'rgba(24, 24, 27, 0.12)',
    '--psb-accent': '#8b5e2b',
    '--psb-accent-ink': '#faf8f4',
  },
};

function buildSamplePhotoDataUri(index: number, tone: 'dark' | 'light'): string {
  const palettes =
    tone === 'light'
      ? [
          ['#d6cec0', '#9f9482', '#6b6152'],
          ['#c9c2b6', '#8d867a', '#59534b'],
          ['#dcd4c6', '#a89b86', '#726755'],
        ]
      : [
          ['#262b36', '#465063', '#8c7a5b'],
          ['#1f252e', '#3c4556', '#75664c'],
          ['#2a2d34', '#4d5361', '#9c8662'],
        ];
  const [c1, c2, c3] = palettes[index % palettes.length]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" viewBox="0 0 900 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="65%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/></linearGradient></defs><rect width="900" height="600" fill="url(#g)"/><circle cx="620" cy="210" r="95" fill="${c3}" fill-opacity="0.35"/><path d="M0 470 L280 310 L520 430 L740 280 L900 390 L900 600 L0 600 Z" fill="${c1}" fill-opacity="0.45"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function parseRenderDataJson(raw: string | undefined): {
  readonly text: Record<string, string>;
  readonly paragraphs: Record<string, readonly string[]>;
  readonly link: Record<string, { readonly label: string; readonly url: string }>;
  readonly items: readonly Record<string, unknown>[];
  readonly params: Record<string, unknown>;
} {
  const empty = {
    text: {} as Record<string, string>,
    paragraphs: {} as Record<string, readonly string[]>,
    link: {} as Record<string, { readonly label: string; readonly url: string }>,
    items: [] as readonly Record<string, unknown>[],
    params: {} as Record<string, unknown>,
  };
  if (raw === undefined || raw.trim() === '') {
    return empty;
  }
  try {
    const parsed = JSON.parse(stripBom(raw)) as unknown;
    if (!isRecord(parsed)) return empty;
    const text: Record<string, string> = {};
    if (isRecord(parsed['text'])) {
      for (const [k, v] of Object.entries(parsed['text'])) {
        if (typeof v === 'string') {
          text[k] = v;
        } else if (isRecord(v)) {
          const localized = v['zh-CN'] ?? v['en'] ?? Object.values(v)[0];
          if (typeof localized === 'string') {
            text[k] = localized;
          }
        }
      }
    }
    const paragraphs: Record<string, readonly string[]> = {};
    if (isRecord(parsed['paragraphs'])) {
      for (const [k, v] of Object.entries(parsed['paragraphs'])) {
        if (Array.isArray(v)) {
          paragraphs[k] = v.filter((item): item is string => typeof item === 'string');
        }
      }
    }
    const link: Record<string, { readonly label: string; readonly url: string }> = {};
    if (isRecord(parsed['link'])) {
      for (const [k, v] of Object.entries(parsed['link'])) {
        if (isRecord(v) && typeof v['label'] === 'string') {
          link[k] = {
            label: v['label'],
            url: typeof v['url'] === 'string' ? v['url'] : '#',
          };
        }
      }
    }
    const items = Array.isArray(parsed['items'])
      ? parsed['items'].filter((item): item is Record<string, unknown> => isRecord(item))
      : [];
    const params = isRecord(parsed['params']) ? parsed['params'] : {};
    return { text, paragraphs, link, items, params };
  } catch {
    return empty;
  }
}

function isInlineOrLoopbackImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (
    /^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml);base64,/iu.test(trimmed) ||
    trimmed.toLowerCase().startsWith('blob:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

/**
 * 渲染独立自包含原型 HTML（注入 `--psb-*` 主题令牌、示例照片与受审交互脚本），
 * 供 `checkPrototype` 双视口审计与 `promotePrototype` 640px 双底色缩略图截取共用。
 */
export function renderPrototypeThumbnailHtml(options: {
  readonly title: string;
  readonly html: string;
  readonly css: string;
  readonly script?: string;
  readonly dataJson?: string;
  readonly tone: 'dark' | 'light';
  readonly themeVars: Readonly<Record<string, string>>;
  readonly reducedMotion?: boolean;
}): string {
  const mergedVars = { ...options.themeVars, ...TONE_PALETTE_OVERRIDES[options.tone] };
  const rootCssVars = Object.entries(mergedVars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ');

  const data = parseRenderDataJson(options.dataJson);
  const defaultItems: readonly Record<string, unknown>[] = [0, 1, 2].map((idx) => {
    const uri = buildSamplePhotoDataUri(idx, options.tone);
    return {
      title: `${options.title} ${String(idx + 1)}`,
      caption: `${options.title} · ${String(idx + 1)}`,
      src: uri,
      image: uri,
      alt: `${options.title} ${String(idx + 1)}`,
      url: '#preview',
    };
  });
  const resolvedItems: readonly Record<string, unknown>[] =
    data.items.length > 0
      ? data.items.map((item, idx) => {
          const fallbackUri = buildSamplePhotoDataUri(idx, options.tone);
          const rawImage = typeof item['image'] === 'string' ? item['image'] : '';
          const rawSrc = typeof item['src'] === 'string' ? item['src'] : '';
          const image = isInlineOrLoopbackImageSrc(rawImage) ? rawImage : fallbackUri;
          const src = isInlineOrLoopbackImageSrc(rawSrc) ? rawSrc : image;
          return {
            ...item,
            image,
            src,
            alt:
              typeof item['alt'] === 'string' ? item['alt'] : `${options.title} ${String(idx + 1)}`,
            caption:
              typeof item['caption'] === 'string'
                ? item['caption']
                : `${options.title} · ${String(idx + 1)}`,
          };
        })
      : defaultItems;

  let bodyHtml = options.html;

  bodyHtml = bodyHtml.replace(/\{\{#items\}\}([\s\S]*?)\{\{\/items\}\}/gu, (_m, inner: string) =>
    resolvedItems
      .map((item) =>
        inner.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/gu, (_m2, key: string) => {
          const lookupKey = key.startsWith('item.') ? key.slice('item.'.length) : key;
          const val = item[lookupKey] ?? item[key];
          if (typeof val === 'string') {
            return lookupKey === 'src' || lookupKey === 'image' || lookupKey === 'url'
              ? escapeHtml(val)
              : escapeHtml(val);
          }
          return '';
        }),
      )
      .join('\n'),
  );

  bodyHtml = bodyHtml
    .replace(/\{\{#links\.[^}]+\}\}[\s\S]*?\{\{\/links\.[^}]+\}\}/gu, '')
    .replace(
      /\{\{#paragraphs\.([A-Za-z0-9._-]+)\}\}([\s\S]*?)\{\{\/paragraphs\.\1\}\}/gu,
      (_m, key: string, inner: string) => {
        const list = data.paragraphs[key] ?? [`${options.title} 摄影叙事示例段落。`];
        return list.map((text) => inner.replace(/\{\{\.\}\}/gu, escapeHtml(text))).join('\n');
      },
    )
    .replace(/\{\{(?:text|richtext)\.([a-z0-9][a-z0-9_-]*)\}\}/gu, (_match, key: string) =>
      escapeHtml(data.text[key] ?? options.title),
    )
    .replace(/\{\{paragraphs\.([a-z0-9][a-z0-9_-]*)\}\}/gu, (_match, key: string) =>
      escapeHtml(data.paragraphs[key]?.[0] ?? `${options.title} 摄影叙事示例。`),
    )
    .replace(/\{\{link\.([a-z0-9][a-z0-9_-]*)(?:\.href)?\}\}/gu, (full, key: string) => {
      if (full.endsWith('.href}}')) {
        return escapeHtml(data.link[key]?.url ?? '#preview');
      }
      return escapeHtml(data.link[key]?.label ?? options.title);
    })
    .replace(/\{\{link\.[^}]+\}\}/gu, '#');

  let imgCounter = 0;
  bodyHtml = bodyHtml.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']*)\2/giu,
    (_m, prefix: string, quote: string, srcVal: string) => {
      const idx = imgCounter;
      imgCounter += 1;
      if (isInlineOrLoopbackImageSrc(srcVal)) {
        return `${prefix}${quote}${srcVal}${quote}`;
      }
      const fallbackUri = buildSamplePhotoDataUri(idx, options.tone);
      return `${prefix}${quote}${fallbackUri}${quote}`;
    },
  );

  bodyHtml = bodyHtml.replace(/\{\{[^{}]+\}\}/gu, escapeHtml(options.title));
  bodyHtml = sanitizePrototypeFragmentHtml(bodyHtml, { allowSvgDataUri: true });

  if (bodyHtml.trim() === '') {
    bodyHtml = `<section data-slot="root"><h2>${escapeHtml(options.title)}</h2></section>`;
  }

  const safeCss = sanitizePrototypeCss(options.css);
  const csp =
    "default-src 'none'; style-src 'unsafe-inline'; script-src data:; img-src data: blob: http://127.0.0.1:*; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

  const motion = options.reducedMotion === true ? 'reduced' : 'normal';
  let runnerTag = '';
  if (
    options.script !== undefined &&
    options.script.trim() !== '' &&
    validateCustomBlockScript(options.script).ok
  ) {
    const scriptDataUri = `data:text/javascript;base64,${Buffer.from(options.script, 'utf8').toString('base64')}`;
    const runnerBody = `const root = document.getElementById('psb-proto-root');
if (root) {
  const reducedMotion = root.dataset.motion === 'reduced';
  let inputs = {};
  let params = {};
  try { inputs = JSON.parse(root.dataset.inputs || '{}'); } catch {}
  try { params = JSON.parse(root.dataset.params || '{}'); } catch {}
  const controller = new AbortController();
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  try {
    const mod = await import(${JSON.stringify(scriptDataUri)});
    if (typeof mod.init === 'function') {
      await mod.init({ root, inputs, params, signal: controller.signal, reducedMotion });
    }
  } catch (err) {
    console.error(err);
  }
}`;
    const runnerDataUri = `data:text/javascript;base64,${Buffer.from(runnerBody, 'utf8').toString('base64')}`;
    runnerTag = `<script type="module" src="${runnerDataUri}"></script>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN" data-tone="${options.tone}" data-motion="${motion}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />
  <title>${escapeHtml(options.title)}</title>
  <style>:root { ${rootCssVars} } *, *::before, *::after { box-sizing: border-box; } html, body { margin: 0; padding: 0; background: var(--psb-bg); color: var(--psb-ink); font-family: var(--psb-font-body, system-ui, sans-serif); } #psb-proto-root { padding: 16px; } img { max-width: 100%; height: auto; } ${motion === 'reduced' ? '*, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; scroll-behavior: auto !important; }' : ''} ${safeCss}</style>
</head>
<body>
  <main id="psb-proto-root" class="psb-block-scope" data-psb-instance="proto-preview" data-psb-root="proto-preview" data-tone="${options.tone}" data-motion="${motion}" data-inputs="${escapeHtml(JSON.stringify(data.text))}" data-params="${escapeHtml(JSON.stringify(data.params))}">${bodyHtml}</main>
  ${runnerTag}
</body>
</html>`;
}

function createInMemoryBlockSource(
  blockId: string,
  version: string,
  files: StagedBlockFilesPayload,
): ResourceSource {
  const prefix = `${blockId}/${version}`;
  const table = new Map<string, Uint8Array>();
  const enc = new TextEncoder();

  table.set(`${prefix}/block.json`, enc.encode(files['block.json']));
  table.set(`${prefix}/index.html`, enc.encode(files['index.html']));
  table.set(`${prefix}/style.css`, enc.encode(files['style.css']));
  if (files['script.mjs'] !== undefined) {
    table.set(`${prefix}/script.mjs`, enc.encode(files['script.mjs']));
  }
  if (files['thumb-dark.webp'] !== undefined) {
    table.set(
      `${prefix}/thumb-dark.webp`,
      new Uint8Array(Buffer.from(files['thumb-dark.webp'], 'base64')),
    );
  }
  if (files['thumb-light.webp'] !== undefined) {
    table.set(
      `${prefix}/thumb-light.webp`,
      new Uint8Array(Buffer.from(files['thumb-light.webp'], 'base64')),
    );
  }

  return {
    rootPath(): Promise<string> {
      return Promise.resolve('/virtual-blocks');
    },
    readFile(relPath: string): Promise<Uint8Array | null> {
      return Promise.resolve(table.get(relPath) ?? null);
    },
    statFile(relPath: string): Promise<'file' | 'directory' | 'other' | null> {
      if (table.has(relPath)) {
        return Promise.resolve('file');
      }
      if (relPath === '' || relPath === blockId || relPath === prefix) {
        return Promise.resolve('directory');
      }
      return Promise.resolve(null);
    },
    listDir(relPath: string): Promise<string[] | null> {
      if (relPath === '') {
        return Promise.resolve([blockId]);
      }
      if (relPath === blockId) {
        return Promise.resolve([version]);
      }
      if (relPath === prefix) {
        return Promise.resolve([...table.keys()].map((k) => k.slice(prefix.length + 1)).sort());
      }
      return Promise.resolve(null);
    },
    realpath(relPath: string): Promise<string | null> {
      return Promise.resolve(`/virtual-blocks/${relPath}`);
    },
  };
}

function diagnosticsToFailure(issues: readonly PrototypeAuditIssue[]): CliFailure {
  const diagnostics: Diagnostic[] = issues
    .filter((issue) => issue.severity === 'error')
    .map((issue) => ({
      code: 'block.resource_invalid',
      severity: 'error',
      params: {
        blockId: issue.file ?? issue.source,
        resource: issue.code,
        reason: issue.message,
      },
      target: {
        kind: 'artifact',
        id: issue.file ?? issue.source,
      },
    }));
  return diagnosticsError(diagnostics);
}

/** 初始化或重置 `.studio/ai-prototypes/<protoId>/` 交互原型草案。 */
export async function initPrototype(
  root: string,
  input: PrototypeInitInput,
  deps: KernelDeps,
): Promise<PrototypeFactoryResult<PrototypeWorkspace>> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (!isValidPrototypeId(input.id)) {
    return {
      ok: false,
      failure: usageError({
        arg: 'id',
        expected: '2..64 位小写字母/数字/连字符/下划线（非保留名）',
        received: input.id,
      }),
    };
  }
  const title = input.title.trim();
  if (title === '') {
    return {
      ok: false,
      failure: usageError({ arg: 'title', expected: '非空标题', received: input.title }),
    };
  }

  const rawKinds =
    input.targetPageKinds !== undefined && input.targetPageKinds.length > 0
      ? input.targetPageKinds
      : (['custom'] as const);
  for (const kind of rawKinds) {
    if (!VALID_PAGE_KINDS.has(kind)) {
      return {
        ok: false,
        failure: usageError({
          arg: 'targetPageKinds',
          expected: 'home | gallery | about | detail-preset | custom',
          received: String(kind),
        }),
      };
    }
  }

  const existing = await readPrototype(root, input.id).catch(() => null);
  const nowIso = deps.now().toISOString();
  const useDefaultStarter =
    input.html === undefined && input.css === undefined && input.script === undefined;

  const files: Partial<Record<PrototypeFileName, string>> = {};
  files['fragment.html'] = input.html ?? existing?.files['fragment.html'] ?? STARTER_FRAGMENT_HTML;
  files['style.css'] = input.css ?? existing?.files['style.css'] ?? STARTER_STYLE_CSS;
  if (input.script !== undefined) {
    files['script.mjs'] = input.script;
  } else if (existing?.files['script.mjs'] !== undefined) {
    files['script.mjs'] = existing.files['script.mjs'];
  } else if (useDefaultStarter) {
    files['script.mjs'] = STARTER_SCRIPT_MJS;
  }
  if (input.dataJson !== undefined) {
    files['data.json'] = input.dataJson;
  } else if (existing?.files['data.json'] !== undefined) {
    files['data.json'] = existing.files['data.json'];
  } else {
    files['data.json'] = buildStarterDataJson(title);
  }

  const manifest: PrototypeManifest = {
    version: 1,
    id: input.id,
    title,
    ...(input.summary !== undefined
      ? { summary: input.summary }
      : existing?.manifest.summary !== undefined
        ? { summary: existing.manifest.summary }
        : {}),
    status:
      existing?.manifest.status === 'promoted' ? 'draft' : (existing?.manifest.status ?? 'draft'),
    targetPageKinds: [...new Set(rawKinds)],
    tone: input.tone ?? existing?.manifest.tone ?? 'dark',
    createdAt: existing?.manifest.createdAt ?? nowIso,
    updatedAt: nowIso,
    ...(input.sourceSessionId !== undefined ? { sourceSessionId: input.sourceSessionId } : {}),
  };

  try {
    const workspace = await writePrototypeFiles(root, input.id, { manifest, files });
    return { ok: true, value: workspace };
  } catch (error) {
    return { ok: false, failure: ioFailureOf(error) };
  }
}

/** 对原型草案执行 HTML + CSS + script.mjs + 可选视觉 4 项审计并产出红黄绿灯报告。 */
export async function checkPrototype(
  root: string,
  protoId: string,
  deps: KernelDeps,
  options?: { readonly visualCaptureProvider?: VisualCaptureProvider },
): Promise<PrototypeFactoryResult<PrototypeCheckReport>> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (!isValidPrototypeId(protoId)) {
    return {
      ok: false,
      failure: usageError({
        arg: 'id',
        expected: '2..64 位合法原型 ID',
        received: protoId,
      }),
    };
  }

  let workspace: PrototypeWorkspace | null;
  try {
    workspace = await readPrototype(root, protoId);
  } catch (error) {
    return {
      ok: false,
      failure: preconditionError(
        'invalid-state',
        `.studio/ai-prototypes/${protoId}: ${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }
  if (workspace === null) {
    return {
      ok: false,
      failure: preconditionError('not-found', `.studio/ai-prototypes/${protoId}/prototype.json`),
    };
  }

  const issues: PrototypeAuditIssue[] = [];
  const html = workspace.files['fragment.html'];
  const css = workspace.files['style.css'];
  const script = workspace.files['script.mjs'];
  const dataJson = workspace.files['data.json'];

  const idMap = new Map<string, string>();

  // 1. HTML 检查
  if (html === undefined || html.trim() === '') {
    issues.push({
      source: 'html',
      code: 'html.missing',
      severity: 'error',
      message: '缺少 fragment.html 或内容为空',
      file: 'fragment.html',
      line: 1,
      column: 1,
    });
  } else {
    const tags = scanPrototypeHtmlTags(html);
    for (const tag of tags) {
      if (FORBIDDEN_HTML_TAGS.has(tag.tagName)) {
        issues.push({
          source: 'html',
          code: 'html.forbidden_tag',
          severity: 'error',
          message: `禁用 HTML 标签 <${tag.tagName}>`,
          file: 'fragment.html',
          line: tag.line,
        });
      }
      for (const attr of tag.attrs) {
        const attrName = attr.name.toLowerCase();
        if (/^on[a-z]+$/iu.test(attrName) || FORBIDDEN_HTML_ATTRS.has(attrName)) {
          issues.push({
            source: 'html',
            code: 'html.forbidden_attr',
            severity: 'error',
            message: `禁用属性 ${attr.name}`,
            file: 'fragment.html',
            line: tag.line,
          });
        }
        if (
          (attrName === 'src' || attrName === 'poster') &&
          hasForbiddenHtmlUrl(attr.value, false)
        ) {
          issues.push({
            source: 'html',
            code: 'html.unsafe_url',
            severity: 'error',
            message: `禁止外链或危险协议资源：${attr.value}`,
            file: 'fragment.html',
            line: tag.line,
          });
        }
        if (attrName === 'ping') {
          const tokens = attr.value.trim().split(/\s+/u).filter(Boolean);
          if (tokens.some((token) => hasForbiddenHtmlUrl(token, false))) {
            issues.push({
              source: 'html',
              code: 'html.unsafe_url',
              severity: 'error',
              message: `禁止外链或危险协议资源：${attr.value}`,
              file: 'fragment.html',
              line: tag.line,
            });
          }
        }
        if (
          (attrName === 'href' || attrName === 'xlink:href') &&
          hasForbiddenHtmlUrl(attr.value, tag.tagName === 'a' && attrName === 'href')
        ) {
          issues.push({
            source: 'html',
            code: 'html.unsafe_url',
            severity: 'error',
            message: `禁止危险链接协议：${attr.value}`,
            file: 'fragment.html',
            line: tag.line,
          });
        }
        if (attrName === 'id' && attr.value !== '') {
          idMap.set(attr.value, `psb-p-${attr.value}`);
        }
        if (attrName === 'style') {
          if (hasExternalCssUrl(attr.value)) {
            issues.push({
              source: 'html',
              code: 'html.remote_style_url',
              severity: 'error',
              message: '行内 style 禁止外部 url() 资源',
              file: 'fragment.html',
              line: tag.line,
            });
          }
          const inlineScope = inspectCssScope(`a{${attr.value}}`, {
            allowFontFace: false,
            idMap,
          });
          if (!inlineScope.ok) {
            for (const diag of inlineScope.diagnostics) {
              issues.push({
                source: 'html',
                code: `html.style_${diag.reason}`,
                severity: 'error',
                message: `行内 style 违规：${diag.detail}`,
                file: 'fragment.html',
                line: tag.line,
              });
            }
          }
        }
      }
    }

    const hasSlotOrMarker =
      /data-slot\s*=/iu.test(html) ||
      /\{\{(?:text|paragraphs|richtext|link)\.[a-z0-9._-]+|\{\{#(?:items|links\.[a-z0-9._-]+)\}\}/u.test(
        html,
      );
    if (!hasSlotOrMarker) {
      issues.push({
        source: 'html',
        code: 'html.no_slots',
        severity: 'warning',
        message: '建议声明 {{text.*}} 或 data-slot 插槽以便转正复用',
        file: 'fragment.html',
      });
    }
  }

  // 2. CSS 检查
  if (css === undefined || css.trim() === '') {
    issues.push({
      source: 'css',
      code: 'css.missing',
      severity: 'error',
      message: '缺少 style.css 或内容为空',
      file: 'style.css',
      line: 1,
      column: 1,
    });
  } else {
    const cssScope = inspectCssScope(css, { allowFontFace: false, idMap });
    if (!cssScope.ok) {
      for (const diag of cssScope.diagnostics) {
        issues.push({
          source: 'css',
          code: `css.${diag.reason}`,
          severity: 'error',
          message: diag.detail,
          file: 'style.css',
          line: diag.line,
          column: diag.column,
        });
      }
    }

    const decls = scanCssDeclarations(css);
    let hasPsbToken = css.includes('--psb-');
    for (const decl of decls) {
      if (decl.value.includes('--psb-')) {
        hasPsbToken = true;
      }
      if (hasExternalCssUrl(decl.value)) {
        issues.push({
          source: 'css',
          code: 'css.remote_url',
          severity: 'error',
          message: `CSS 禁止外部 url()：${decl.prop}`,
          file: 'style.css',
          line: decl.line,
          column: decl.column,
        });
      }
      if (hasHardcodedColorOutsideTokenFallback(decl.value)) {
        issues.push({
          source: 'css',
          code: 'css.hardcoded_color',
          severity: 'warning',
          message: `建议将 ${decl.prop}: ${decl.value} 替换为 --psb-* 主题变量`,
          file: 'style.css',
          line: decl.line,
          column: decl.column,
        });
      }
    }
    if (!hasPsbToken) {
      issues.push({
        source: 'css',
        code: 'css.missing_tokens',
        severity: 'warning',
        message: '建议引用 --psb-bg / --psb-ink / --psb-accent 等站点主题变量',
        file: 'style.css',
        line: 1,
        column: 1,
      });
    }
  }

  // 3. Script 检查
  if (script !== undefined) {
    const scriptRes = validateCustomBlockScript(script);
    if (!scriptRes.ok) {
      for (const violation of scriptRes.violations) {
        issues.push({
          source: 'script',
          code: `script.${violation.reason}`,
          severity: 'error',
          message: violation.detail,
          file: 'script.mjs',
          line: violation.line,
          column: violation.column,
        });
      }
    }
  }

  // 4. data.json 检查
  if (dataJson !== undefined && dataJson.trim() !== '') {
    try {
      const parsed = JSON.parse(stripBom(dataJson)) as unknown;
      if (!isRecord(parsed)) {
        issues.push({
          source: 'manifest',
          code: 'data.invalid_shape',
          severity: 'error',
          message: 'data.json 必须是 JSON 对象',
          file: 'data.json',
          line: 1,
          column: 1,
        });
      }
    } catch (error) {
      issues.push({
        source: 'manifest',
        code: 'data.invalid_json',
        severity: 'error',
        message: error instanceof Error ? error.message : 'data.json 解析失败',
        file: 'data.json',
        line: 1,
        column: 1,
      });
    }
  }

  // 5. 可选视觉拍图审计
  const provider =
    options?.visualCaptureProvider ??
    deps.visualCaptureProvider ??
    resolveVisualCaptureProvider(deps);
  const hasStaticErrors = issues.some((issue) => issue.severity === 'error');
  let visualAudit: PrototypeVisualAuditInfo = {
    skipped: true,
    backend: provider.backend,
    reason: hasStaticErrors
      ? 'static-errors'
      : provider.backend === 'unavailable'
        ? 'no-capture-backend'
        : 'missing-source-files',
  };

  if (!hasStaticErrors && html !== undefined && css !== undefined) {
    const projectDoc = await readProjectDocument(root).catch(() => null);
    const theme =
      projectDoc !== null && projectDoc.ok && projectDoc.value.kind === 'v2'
        ? projectDoc.value.value.site.theme
        : undefined;
    const tokenSnapshot = buildThemeTokensSnapshot(theme);
    const standaloneHtml = renderPrototypeThumbnailHtml({
      title: workspace.manifest.title,
      html,
      css,
      ...(script === undefined ? {} : { script }),
      ...(dataJson === undefined ? {} : { dataJson }),
      tone: workspace.manifest.tone ?? 'dark',
      themeVars: tokenSnapshot.cssVariables,
      reducedMotion: false,
    });
    try {
      const capture = await provider.capture({
        target: { kind: 'html', html: standaloneHtml },
        viewports: STANDARD_AUDIT_VIEWPORTS,
        format: 'webp',
        reducedMotion: false,
      });
      if (!capture.available) {
        visualAudit = {
          skipped: true,
          backend: capture.backend,
          reason: capture.reason ?? 'no-capture-backend',
        };
      } else {
        const auditSummary = evaluateVisualAudit(capture);
        for (const vIssue of auditSummary.issues) {
          issues.push({
            source: 'visual',
            code: vIssue.code,
            severity: vIssue.severity,
            message: vIssue.message,
          });
        }
        visualAudit = {
          skipped: false,
          backend: capture.backend,
          capture,
        };
      }
    } catch {
      visualAudit = {
        skipped: true,
        reason: 'capture-failed',
      };
    }
  }

  const errorCount = issues.filter((issue) => issue.severity === 'error').length;
  const warningCount = issues.filter((issue) => issue.severity === 'warning').length;
  const verdict: PrototypeCheckVerdict =
    errorCount > 0 ? 'red' : warningCount > 0 ? 'yellow' : 'green';

  return {
    ok: true,
    value: {
      protoId,
      passed: errorCount === 0,
      verdict,
      issues,
      errorCount,
      warningCount,
      visualAudit,
      checkedAt: deps.now().toISOString(),
    },
  };
}

/**
 * 确定性安全自动修复：
 * - 去 BOM 与行尾空格，统一 LF；
 * - 清理无害空注释 `/* *\/`；
 * - 若 CSS 缺少 `--psb-*` 引用且可安全解析，补齐安全容器令牌兜底规则；
 * - 补全 `prototype.json` 合法默认值；
 * - 绝不猜测或改写安全违例（`eval` / `fetch` / `@import` / `position: fixed` / `<script>`）。
 */
export async function autoFixPrototype(
  root: string,
  protoId: string,
  deps: KernelDeps,
  options?: { readonly visualCaptureProvider?: VisualCaptureProvider },
): Promise<
  PrototypeFactoryResult<{
    readonly workspace: PrototypeWorkspace;
    readonly report: PrototypeCheckReport;
    readonly fixesApplied: readonly string[];
  }>
> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (!isValidPrototypeId(protoId)) {
    return {
      ok: false,
      failure: usageError({ arg: 'id', expected: '2..64 位合法原型 ID', received: protoId }),
    };
  }
  const existing = await readPrototype(root, protoId).catch(() => null);
  if (existing === null) {
    return {
      ok: false,
      failure: preconditionError('not-found', `.studio/ai-prototypes/${protoId}/prototype.json`),
    };
  }

  const fixesApplied: string[] = [];
  const nextFiles: Partial<Record<PrototypeFileName, string>> = {};

  if (existing.files['fragment.html'] !== undefined) {
    const cleaned = normalizeTextLines(existing.files['fragment.html']);
    if (cleaned !== existing.files['fragment.html']) {
      fixesApplied.push('html.whitespace');
    }
    nextFiles['fragment.html'] = cleaned;
  }

  if (existing.files['style.css'] !== undefined) {
    let css = normalizeTextLines(existing.files['style.css']);
    const withoutEmptyComments = css.replace(/\/\*\s*\*\//gu, '');
    if (withoutEmptyComments !== css) {
      css = withoutEmptyComments;
      fixesApplied.push('css.empty_comments');
    }
    const cssScopeCheck = inspectCssScope(css, { allowFontFace: false });
    const canParseCss =
      cssScopeCheck.ok || cssScopeCheck.diagnostics.every((d) => d.reason !== 'css-parse');
    if (canParseCss && !css.includes('--psb-')) {
      const tokenFallbackRule =
        ':where([data-slot="root"], .psb-proto-card) { color: var(--psb-ink, inherit); font-family: var(--psb-font-body, system-ui, sans-serif); }\n';
      css = `${tokenFallbackRule}\n${css.trimStart()}`;
      fixesApplied.push('css.token_fallback');
    }
    if (css !== existing.files['style.css']) {
      fixesApplied.push('css.normalized');
    }
    nextFiles['style.css'] = css;
  }

  if (existing.files['script.mjs'] !== undefined) {
    const cleaned = normalizeTextLines(existing.files['script.mjs']);
    if (cleaned !== existing.files['script.mjs']) {
      fixesApplied.push('script.whitespace');
    }
    nextFiles['script.mjs'] = cleaned;
  }

  if (existing.files['data.json'] !== undefined) {
    const cleaned = normalizeTextLines(existing.files['data.json']);
    if (cleaned !== existing.files['data.json']) {
      fixesApplied.push('data.whitespace');
    }
    nextFiles['data.json'] = cleaned;
  }

  const nextManifest: PrototypeManifest = {
    ...existing.manifest,
    title: existing.manifest.title.trim() || existing.manifest.id,
    targetPageKinds:
      existing.manifest.targetPageKinds.length > 0 ? existing.manifest.targetPageKinds : ['custom'],
    tone: existing.manifest.tone ?? 'dark',
    updatedAt: deps.now().toISOString(),
  };

  let workspace: PrototypeWorkspace;
  try {
    workspace = await writePrototypeFiles(root, protoId, {
      manifest: nextManifest,
      files: nextFiles,
    });
  } catch (error) {
    return { ok: false, failure: ioFailureOf(error) };
  }

  const checked = await checkPrototype(root, protoId, deps, options);
  if (!checked.ok) {
    return checked;
  }

  return {
    ok: true,
    value: {
      workspace,
      report: checked.value,
      fixesApplied: [...new Set(fixesApplied)],
    },
  };
}

async function capturePromoteThumbnails(
  provider: VisualCaptureProvider | undefined,
  options: {
    readonly title: string;
    readonly html: string;
    readonly css: string;
    readonly script?: string;
    readonly dataJson?: string;
    readonly themeVars: Readonly<Record<string, string>>;
  },
): Promise<{ readonly thumbDark?: string; readonly thumbLight?: string }> {
  if (provider === undefined) {
    return {};
  }
  const tones: readonly ('dark' | 'light')[] = ['dark', 'light'];
  let thumbDark: string | undefined;
  let thumbLight: string | undefined;

  for (const tone of tones) {
    const standalone = renderPrototypeThumbnailHtml({
      title: options.title,
      html: options.html,
      css: options.css,
      ...(options.script === undefined ? {} : { script: options.script }),
      ...(options.dataJson === undefined ? {} : { dataJson: options.dataJson }),
      tone,
      themeVars: options.themeVars,
      reducedMotion: true,
    });
    const viewport = buildThumbViewportSpec(tone);
    try {
      const res = await provider.capture({
        target: { kind: 'html', html: standalone },
        viewports: [viewport],
        format: 'webp',
        reducedMotion: true,
      });
      if (!res.available) {
        break;
      }
      const first = res.viewports[0];
      if (first !== undefined && first.ok && first.base64 !== '') {
        if (tone === 'dark') {
          thumbDark = first.base64;
        } else {
          thumbLight = first.base64;
        }
      }
    } catch {
      // 忽略单张缩略图捕捉失败，回退无图模式
    }
  }
  return {
    ...(thumbDark === undefined ? {} : { thumbDark }),
    ...(thumbLight === undefined ? {} : { thumbLight }),
  };
}

function buildInitialBlockBindings(
  inputs: readonly BlockInput[],
  sampleText: Readonly<Record<string, string>>,
  title: string,
): Record<string, Binding> {
  const bindings: Record<string, Binding> = {};
  for (const input of inputs) {
    if (input.type === 'text') {
      const textValue = sampleText[input.name] ?? title;
      bindings[input.name] = {
        type: 'text',
        value: {
          'zh-CN': textValue,
          'zh-TW': textValue,
          en: textValue,
          ja: textValue,
        },
      };
    } else if (input.type === 'links') {
      bindings[input.name] = {
        type: 'links',
        entries: [],
      };
    } else if (input.type === 'works') {
      bindings[input.name] = {
        type: 'works',
        workIds: [],
      };
    } else if (input.type === 'assets') {
      bindings[input.name] = {
        type: 'assets',
        assetIds: [],
      };
    }
  }
  return bindings;
}

/**
 * 四步原型转正工厂：
 * 1. 审计（HTML / CSS / script.mjs / 可选视觉）；
 * 2. 契约提取与摘要计算（`block.json` + `index.html` + `style.css` + `script.mjs?`）；
 * 3. 可选 640px 深/浅双底色缩略图；
 * 4. `--dry-run` 零写盘返回计划，否则按 `.studio/ai-policy.json` 走暂存提案或取锁直写提交。
 */
export async function promotePrototype(
  root: string,
  input: PrototypePromoteInput,
  deps: KernelDeps,
  options?: { readonly visualCaptureProvider?: VisualCaptureProvider },
): Promise<PrototypeFactoryResult<PrototypePromoteResult>> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (!isValidPrototypeId(input.protoId)) {
    return {
      ok: false,
      failure: usageError({ arg: 'id', expected: '2..64 位合法原型 ID', received: input.protoId }),
    };
  }

  const workspace = await readPrototype(root, input.protoId).catch(() => null);
  if (workspace === null) {
    return {
      ok: false,
      failure: preconditionError(
        'not-found',
        `.studio/ai-prototypes/${input.protoId}/prototype.json`,
      ),
    };
  }

  // Step 1: 审计
  const checkRes = await checkPrototype(root, input.protoId, deps, options);
  if (!checkRes.ok) {
    return checkRes;
  }
  const checkReport = checkRes.value;
  if (!checkReport.passed) {
    return { ok: false, failure: diagnosticsToFailure(checkReport.issues) };
  }

  const html = workspace.files['fragment.html'] ?? '';
  const css = workspace.files['style.css'] ?? '';
  const script = workspace.files['script.mjs'];
  const dataJson = workspace.files['data.json'];

  const rawBlockId =
    input.blockId ??
    workspace.manifest.suggestedBlockId ??
    normalizeToBlockSlug(workspace.manifest.id);
  const blockSlugCheck = BlockSlugSchema.safeParse(rawBlockId);
  if (!blockSlugCheck.success) {
    return {
      ok: false,
      failure: usageError({
        arg: 'blockId',
        expected: '小写字母/数字/连字符 slug（如 my-custom-block）',
        received: rawBlockId,
      }),
    };
  }
  const blockId = blockSlugCheck.data;

  const rawVersion = input.version ?? workspace.manifest.suggestedVersion ?? '1.0.0';
  const versionCheck = ExactVersionSchema.safeParse(rawVersion);
  if (!versionCheck.success) {
    return {
      ok: false,
      failure: usageError({
        arg: 'version',
        expected: 'x.y.z 精确版本号',
        received: rawVersion,
      }),
    };
  }
  const version = versionCheck.data;

  const officialBlockIds = await collectOfficialBlockIds(deps.productionStyleFamilyRoots ?? []);
  const lowerBlockId = blockId.toLowerCase();
  for (const official of officialBlockIds) {
    if (official.toLowerCase() === lowerBlockId) {
      return {
        ok: false,
        failure: diagnosticsError([
          {
            code: 'block.invalid_manifest',
            severity: 'error',
            params: { blockId, field: 'id', reason: 'official-name-conflict' },
            target: { kind: 'artifact', id: `blocks/${blockId}/${version}/block.json` },
          },
        ]),
      };
    }
  }

  // Step 2: 抽取契约与文件摘要
  const encoder = new TextEncoder();
  const htmlBytes = encoder.encode(html);
  const cssBytes = encoder.encode(css);
  const scriptBytes = script === undefined ? undefined : encoder.encode(script);

  const htmlSha = computeFileSha256(htmlBytes);
  const cssSha = computeFileSha256(cssBytes);
  const scriptSha = scriptBytes === undefined ? undefined : computeFileSha256(scriptBytes);

  const extracted = inferInputsAndParams(html, dataJson);
  const targetPageKinds: PageKind[] = [...workspace.manifest.targetPageKinds];
  const blockName = localizedText(workspace.manifest.title);
  const blockDesc =
    workspace.manifest.summary !== undefined && workspace.manifest.summary.trim() !== ''
      ? localizedText(workspace.manifest.summary.trim())
      : undefined;

  const projectDoc = await readProjectDocument(root).catch(() => null);
  const theme =
    projectDoc !== null && projectDoc.ok && projectDoc.value.kind === 'v2'
      ? projectDoc.value.value.site.theme
      : undefined;
  const themeSnapshot = buildThemeTokensSnapshot(theme);

  // Step 3: 可选 640px 双底色缩略图
  const promoteProvider =
    options?.visualCaptureProvider ??
    deps.visualCaptureProvider ??
    resolveVisualCaptureProvider(deps);
  const thumbs = await capturePromoteThumbnails(promoteProvider, {
    title: workspace.manifest.title,
    html,
    css,
    ...(script === undefined ? {} : { script }),
    ...(dataJson === undefined ? {} : { dataJson }),
    themeVars: themeSnapshot.cssVariables,
  });

  const previewMeta =
    thumbs.thumbDark !== undefined || thumbs.thumbLight !== undefined
      ? {
          ...(thumbs.thumbDark !== undefined ? { thumbnailDark: 'thumb-dark.webp' } : {}),
          ...(thumbs.thumbLight !== undefined ? { thumbnailLight: 'thumb-light.webp' } : {}),
          ...(thumbs.thumbDark !== undefined
            ? { thumbnail: 'thumb-dark.webp' }
            : thumbs.thumbLight !== undefined
              ? { thumbnail: 'thumb-light.webp' }
              : {}),
          sourceViewport: '640x400',
        }
      : undefined;

  const sourceSha256: Record<string, string> = {
    'index.html': htmlSha,
    'style.css': cssSha,
    ...(scriptSha === undefined ? {} : { 'script.mjs': scriptSha }),
  };

  const manifestWithoutDigest = {
    manifestVersion: 1 as const,
    renderContractVersion: 3 as const,
    id: blockId,
    version,
    styleFamilyId: 'project',
    familyVersion: '1.0.0',
    name: blockName,
    ...(blockDesc === undefined ? {} : { description: blockDesc }),
    category: 'custom',
    provenance: {
      status: 'approved' as const,
      archiveBatch: 'prototype-factory',
      archiveKey: `blocks/${blockId}/${version}`,
      sourceSha256,
    },
    ...(previewMeta === undefined ? {} : { preview: previewMeta }),
    pageKinds: targetPageKinds,
    inputs: extracted.inputs,
    fonts: [] as Array<{ id: string }>,
    variants: [
      {
        id: 'default',
        name: blockName,
        ...(blockDesc === undefined ? {} : { description: blockDesc }),
        files: {
          html: { path: 'index.html', sha256: htmlSha, bytes: htmlBytes.byteLength },
          css: { path: 'style.css', sha256: cssSha, bytes: cssBytes.byteLength },
          ...(scriptBytes !== undefined && scriptSha !== undefined
            ? { script: { path: 'script.mjs', sha256: scriptSha, bytes: scriptBytes.byteLength } }
            : {}),
        },
        ...(extracted.paramsSchema === undefined ? {} : { paramsSchema: extracted.paramsSchema }),
      },
    ],
  };

  const manifestDigest = computeManifestDigest(manifestWithoutDigest);
  const fullManifest: BlockManifest = {
    ...manifestWithoutDigest,
    digest: manifestDigest,
  };
  const blockJsonText = `${JSON.stringify(fullManifest, null, 2)}\n`;

  const filesPayload: StagedBlockFilesPayload = {
    'block.json': blockJsonText,
    'index.html': html,
    'style.css': css,
    ...(script === undefined ? {} : { 'script.mjs': script }),
    ...(thumbs.thumbDark === undefined ? {} : { 'thumb-dark.webp': thumbs.thumbDark }),
    ...(thumbs.thumbLight === undefined ? {} : { 'thumb-light.webp': thumbs.thumbLight }),
  };

  // 内存干跑 loadProjectBlock 确保契约完全闭环
  const memSource = createInMemoryBlockSource(blockId, version, filesPayload);
  const memLoaded = await loadProjectBlock(
    memSource,
    { blockId, version, variantId: 'default' },
    { officialBlockIds },
  );
  if (!memLoaded.ok) {
    return { ok: false, failure: diagnosticsError(memLoaded.diagnostics) };
  }

  const requestedPageId =
    input.addToPageId !== undefined && input.addToPageId.trim() !== ''
      ? input.addToPageId.trim()
      : undefined;
  const targetDir = `blocks/${blockId}/${version}`;

  const resolveTargetPageUpdate = async (
    pageId: string,
  ): Promise<PrototypeFactoryResult<{ readonly page: PageV2; readonly body: string }>> => {
    let pageDoc: Awaited<ReturnType<typeof readPageDocument>> | undefined;
    try {
      pageDoc = await readPageDocument(root, pageId);
    } catch {
      if (pageId === 'home') {
        const allPages = await readPageDocuments(root).catch(() => []);
        const homeEntry = allPages.find(
          (entry) => entry.kind === 'v2' && entry.value.kind === 'home',
        );
        if (homeEntry !== undefined) {
          pageDoc = homeEntry;
        }
      }
    }
    if (pageDoc === undefined) {
      return {
        ok: false,
        failure: preconditionError('not-found', `content/pages/${pageId}.md`),
      };
    }
    if (pageDoc.kind !== 'v2') {
      return {
        ok: false,
        failure: preconditionError('invalid-state', `content/pages/${pageDoc.value.id}.md`),
      };
    }
    const newBlock: BlockInstance = {
      source: 'project',
      instanceId: deps.newId(),
      blockId,
      blockVersion: version,
      variantId: 'default',
      params: extracted.defaultParams,
      bindings: buildInitialBlockBindings(
        extracted.inputs,
        extracted.sampleText,
        workspace.manifest.title,
      ),
    };
    if (!targetPageKinds.includes(pageDoc.value.kind)) {
      return {
        ok: false,
        failure: diagnosticsError([
          {
            code: 'block.incompatible',
            severity: 'error',
            params: {
              blockId,
              instanceId: newBlock.instanceId,
              reason: 'page-kind',
            },
            target: { kind: 'page', id: pageDoc.value.id },
          },
        ]),
      };
    }
    const nextPageCandidate: PageV2 = {
      ...pageDoc.value,
      layout: {
        ...pageDoc.value.layout,
        blocks: [...pageDoc.value.layout.blocks, newBlock],
      },
    };
    const parsedPage = PageV2Schema.safeParse(nextPageCandidate);
    if (!parsedPage.success) {
      return {
        ok: false,
        failure: schemaError(
          parsedPage.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            expected: 'valid PageV2',
            received: issue.message,
            sourceFile: `content/pages/${pageDoc.value.id}.md`,
          })),
        ),
      };
    }
    return { ok: true, value: { page: parsedPage.data, body: pageDoc.body } };
  };

  const makePromoteProposalItem = (
    pageUpdate: { readonly page: PageV2; readonly body: string } | undefined,
  ) => ({
    id: `promote-${blockId}`,
    title: `升格自定义板块 ${blockId}`,
    meta: targetDir,
    operation: 'promote-block' as const,
    targetKind: 'block' as const,
    targetId: blockId,
    targetPath: `${targetDir}/block.json`,
    risk: 'high' as const,
    patch: {
      protoId: input.protoId,
      blockId,
      version,
      blockFiles: filesPayload,
      ...(pageUpdate === undefined ? {} : { page: pageUpdate.page, body: pageUpdate.body }),
    },
  });

  let targetPageUpdate: { readonly page: PageV2; readonly body: string } | undefined;
  if (requestedPageId !== undefined) {
    const resolvedPage = await resolveTargetPageUpdate(requestedPageId);
    if (!resolvedPage.ok) {
      return resolvedPage;
    }
    targetPageUpdate = resolvedPage.value;
    const preOverlay = await validateProposalOverlay(
      root,
      [makePromoteProposalItem(targetPageUpdate)],
      deps,
    );
    if (!preOverlay.ok) {
      return { ok: false, failure: preOverlay.failure };
    }
  }

  const digests: Record<string, string> = {
    'block.json': computeFileSha256(encoder.encode(blockJsonText)),
    'index.html': htmlSha,
    'style.css': cssSha,
    ...(scriptSha === undefined ? {} : { 'script.mjs': scriptSha }),
    ...(thumbs.thumbDark === undefined
      ? {}
      : { 'thumb-dark.webp': computeFileSha256(Buffer.from(thumbs.thumbDark, 'base64')) }),
    ...(thumbs.thumbLight === undefined
      ? {}
      : { 'thumb-light.webp': computeFileSha256(Buffer.from(thumbs.thumbLight, 'base64')) }),
  };

  if (input.dryRun === true) {
    return {
      ok: true,
      value: {
        dryRun: true,
        mode: 'dry-run',
        protoId: input.protoId,
        blockId,
        version,
        targetDir,
        files: filesPayload,
        digests,
        manifestDigest,
        checkReport,
        ...(targetPageUpdate === undefined ? {} : { addedToPageId: targetPageUpdate.page.id }),
      },
    };
  }

  // Step 4: 安全档位门控
  const policyRes = await readAiPolicy(root, deps.now);
  const safetyTier = policyRes.ok ? policyRes.value.safetyTier : 'tiered';

  if (safetyTier !== 'auto') {
    const staged = await stageProposal(
      root,
      {
        title: `转正组件 ${workspace.manifest.title}`,
        summary: `${targetDir}（来自原型 ${input.protoId}）`,
        safetyTier,
        items: [makePromoteProposalItem(targetPageUpdate)],
      },
      deps,
    );
    if (!staged.ok) {
      return { ok: false, failure: staged.failure };
    }

    await writePrototypeFiles(root, input.protoId, {
      manifest: {
        ...workspace.manifest,
        status: 'staged',
        suggestedBlockId: blockId,
        suggestedVersion: version,
        promotedProposalId: staged.value.proposal.id,
        updatedAt: deps.now().toISOString(),
      },
    });

    return {
      ok: true,
      value: {
        dryRun: false,
        mode: 'staged',
        protoId: input.protoId,
        blockId,
        version,
        targetDir,
        files: filesPayload,
        digests,
        manifestDigest,
        checkReport,
        proposalId: staged.value.proposal.id,
        ...(targetPageUpdate === undefined ? {} : { addedToPageId: targetPageUpdate.page.id }),
      },
    };
  }

  // safetyTier === 'auto': 持写锁复查策略与页面 + 原子落盘回滚保护 + 提交 + 更新原型状态为 'promoted'
  const locked = await withWriteLock(
    root,
    {
      appVersion: deps.appVersion,
      ...(input.sessionId === undefined || input.sessionId === ''
        ? {}
        : { sessionId: input.sessionId }),
    },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<
      PrototypeFactoryResult<{
        readonly commitId: string | null;
        readonly addedToPageId?: string;
      }>
    > => {
      const sourceGate = await cliSourceWriteGate(root);
      if (sourceGate !== null) {
        return { ok: false, failure: sourceGate };
      }
      const pendingGate = await pendingHistoryGate(root);
      if (pendingGate !== null) {
        return { ok: false, failure: pendingGate };
      }
      const insidePolicyRes = await readAiPolicy(root, deps.now);
      const insideTier = insidePolicyRes.ok ? insidePolicyRes.value.safetyTier : 'tiered';
      if (insideTier !== 'auto') {
        return {
          ok: false,
          failure: {
            errorKind: 'precondition',
            precondition: {
              reason: 'human-approval-required',
              path: '.studio/ai-policy.json',
            },
          },
        };
      }

      let lockedPageUpdate: { readonly page: PageV2; readonly body: string } | undefined;
      if (requestedPageId !== undefined) {
        const freshPage = await resolveTargetPageUpdate(requestedPageId);
        if (!freshPage.ok) {
          return freshPage;
        }
        lockedPageUpdate = freshPage.value;
        const lockedOverlay = await validateProposalOverlay(
          root,
          [makePromoteProposalItem(lockedPageUpdate)],
          deps,
        );
        if (!lockedOverlay.ok) {
          return { ok: false, failure: lockedOverlay.failure };
        }
      }

      const tracker = createDiskRollbackTracker();
      const blocksRoot = blocksDirPath(root);
      const blockDir = projectBlockDirPath(root, blockId);
      const versionDir = projectBlockDirPath(root, blockId, version);
      const ancestorDirs = [blocksRoot, blockDir, versionDir] as const;
      for (const ancestor of ancestorDirs) {
        const ancestorStat = await lstat(ancestor).catch(() => null);
        if (ancestorStat !== null && ancestorStat.isSymbolicLink()) {
          return { ok: false, failure: preconditionError('invalid-state', targetDir) };
        }
        if (ancestorStat === null) {
          tracker.addUndo(async () => {
            await rmdir(ancestor).catch(() => undefined);
          });
        }
      }

      for (const [name, content] of Object.entries(filesPayload)) {
        if (content === undefined) {
          continue;
        }
        const candidatePath = join(versionDir, name);
        if (validateRelativePath(name) !== null || !isPathWithinRoot(versionDir, candidatePath)) {
          return {
            ok: false,
            failure: preconditionError('invalid-state', `${targetDir}/${name}`),
          };
        }
        const fileStat = await lstat(candidatePath).catch(() => null);
        if (fileStat !== null && fileStat.isSymbolicLink()) {
          return {
            ok: false,
            failure: preconditionError('invalid-state', `${targetDir}/${name}`),
          };
        }
        try {
          await tracker.captureFile(candidatePath);
        } catch (error) {
          return { ok: false, failure: ioFailureOf(error) };
        }
      }

      if (lockedPageUpdate !== undefined) {
        try {
          await tracker.captureFile(join(root, `content/pages/${lockedPageUpdate.page.id}.md`));
        } catch (error) {
          return { ok: false, failure: ioFailureOf(error) };
        }
      }

      let touchedPaths: string[];
      try {
        touchedPaths = [
          ...(await writeStagedBlockFilesToDisk(root, blockId, version, filesPayload)),
        ];
        if (lockedPageUpdate !== undefined) {
          const pageRel = `content/pages/${lockedPageUpdate.page.id}.md`;
          await writeTextAtomic(
            join(root, pageRel),
            writeFrontMatter(lockedPageUpdate.page, lockedPageUpdate.body),
          );
          touchedPaths.push(pageRel);
        }
      } catch (error) {
        await tracker.rollback();
        return { ok: false, failure: ioFailureOf(error) };
      }

      const committed = await commitChanges({
        root,
        command: 'proto promote',
        summary: blockId,
        details: {
          proto: input.protoId,
          block: blockId,
          version,
        },
        paths: touchedPaths.sort(),
        noCommit: input.noCommit === true,
      });
      if (!committed.ok) {
        await tracker.rollback();
        return { ok: false, failure: committed.failure };
      }
      return {
        ok: true,
        value: {
          commitId: committed.commitId,
          ...(lockedPageUpdate === undefined ? {} : { addedToPageId: lockedPageUpdate.page.id }),
        },
      };
    },
  );

  if (!locked.ok) {
    return { ok: false, failure: locked.failure };
  }
  if (!locked.value.ok) {
    return locked.value;
  }

  await writePrototypeFiles(root, input.protoId, {
    manifest: {
      ...workspace.manifest,
      status: 'promoted',
      suggestedBlockId: blockId,
      suggestedVersion: version,
      promotedBlockId: blockId,
      promotedVersion: version,
      updatedAt: deps.now().toISOString(),
    },
  });

  const finalAddedPageId = locked.value.value.addedToPageId ?? targetPageUpdate?.page.id;
  return {
    ok: true,
    value: {
      dryRun: false,
      mode: 'promoted',
      protoId: input.protoId,
      blockId,
      version,
      targetDir,
      files: filesPayload,
      digests,
      manifestDigest,
      checkReport,
      ...(finalAddedPageId === undefined ? {} : { addedToPageId: finalAddedPageId }),
      ...(locked.value.value.commitId === null ? {} : { commitId: locked.value.value.commitId }),
    },
  };
}

/** 从官方风格族或站点私有 `blocks/` 复制一个已有板块到 `.studio/ai-prototypes/<newProtoId>/`。 */
export async function cloneBlockToPrototype(
  root: string,
  input: PrototypeCloneBlockInput,
  deps: KernelDeps,
): Promise<PrototypeFactoryResult<PrototypeCloneBlockResult>> {
  if (!(await isProjectRoot(root))) {
    return { ok: false, failure: preconditionError('not-a-project', root) };
  }
  if (!BlockSlugSchema.safeParse(input.fromBlockId).success) {
    return {
      ok: false,
      failure: usageError({
        arg: 'fromBlock',
        expected: '合法板块 slug',
        received: input.fromBlockId,
      }),
    };
  }
  if (!isValidPrototypeId(input.newProtoId)) {
    return {
      ok: false,
      failure: usageError({
        arg: 'id',
        expected: '2..64 位合法原型 ID',
        received: input.newProtoId,
      }),
    };
  }

  let matchedHtml: string | undefined;
  let matchedCss: string | undefined;
  let matchedScript: string | undefined;
  let matchedManifest: BlockManifest | undefined;
  let matchedFamilyId: string | undefined;
  let matchedVersion: string | undefined;

  const familyRoots = deps.productionStyleFamilyRoots ?? [];
  for (const familyRoot of familyRoots) {
    const source = createNodeResourceSource(familyRoot);
    const family = await loadStyleFamily(source);
    if (!family.ok || family.value.provenance.status !== 'approved') {
      continue;
    }
    if (input.familyId !== undefined && family.value.id !== input.familyId) {
      continue;
    }
    const blockEntry = family.value.blocks.find(
      (b) =>
        b.id === input.fromBlockId && (input.version === undefined || b.version === input.version),
    );
    if (blockEntry === undefined) {
      continue;
    }
    const rawBytes = await source.readFile(
      `blocks/${blockEntry.id}/${blockEntry.version}/block.json`,
    );
    if (rawBytes === null) {
      continue;
    }
    let firstVariantId: string | undefined;
    try {
      const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as {
        variants?: Array<{ id?: string }>;
      };
      firstVariantId = parsed.variants?.[0]?.id;
    } catch {
      firstVariantId = undefined;
    }
    const loaded = await loadBlock(source, {
      blockId: blockEntry.id,
      version: blockEntry.version,
      ...(firstVariantId === undefined ? {} : { variantId: firstVariantId }),
    });
    if (!loaded.ok) {
      continue;
    }
    matchedHtml = loaded.value.html;
    matchedCss = loaded.value.css;
    matchedScript = loaded.value.script;
    matchedManifest = loaded.value.manifest;
    matchedFamilyId = family.value.id;
    matchedVersion = blockEntry.version;
    break;
  }

  if (matchedManifest === undefined && input.familyId === undefined) {
    const { createProjectBlocksReader } = await import('@psb/project-io');
    const reader = createProjectBlocksReader(root);
    const versions = (await reader.listDir(input.fromBlockId)) ?? [];
    const targetVer =
      input.version !== undefined && versions.includes(input.version) ? input.version : versions[0];
    if (targetVer !== undefined) {
      const officialIds = await collectOfficialBlockIds(familyRoots);
      const rawBytes = await reader.readFile(`${input.fromBlockId}/${targetVer}/block.json`);
      let firstVariantId: string | undefined;
      if (rawBytes !== null) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(rawBytes)) as {
            variants?: Array<{ id?: string }>;
          };
          firstVariantId = parsed.variants?.[0]?.id;
        } catch {
          firstVariantId = undefined;
        }
      }
      const loaded = await loadProjectBlock(
        reader,
        {
          blockId: input.fromBlockId,
          version: targetVer,
          ...(firstVariantId === undefined ? {} : { variantId: firstVariantId }),
        },
        { officialBlockIds: officialIds },
      );
      if (loaded.ok) {
        matchedHtml = loaded.value.bundle.html;
        matchedCss = loaded.value.bundle.css;
        matchedScript = loaded.value.bundle.script;
        matchedManifest = loaded.value.bundle.manifest;
        matchedVersion = targetVer;
      }
    }
  }

  if (
    matchedManifest === undefined ||
    matchedHtml === undefined ||
    matchedCss === undefined ||
    matchedVersion === undefined
  ) {
    return {
      ok: false,
      failure: preconditionError('not-found', `blocks/${input.fromBlockId}`),
    };
  }

  const textSeed: Record<string, string> = {};
  for (const inp of matchedManifest.inputs) {
    if (inp.type === 'text') {
      textSeed[inp.name] = matchedManifest.name['zh-CN'] ?? input.fromBlockId;
    }
  }
  const dataJson = `${JSON.stringify({ text: textSeed, params: {} }, null, 2)}\n`;

  const initRes = await initPrototype(
    root,
    {
      id: input.newProtoId,
      title: input.title ?? matchedManifest.name['zh-CN'] ?? input.fromBlockId,
      targetPageKinds: matchedManifest.pageKinds,
      html: matchedHtml,
      css: matchedCss,
      ...(matchedScript === undefined ? {} : { script: matchedScript }),
      dataJson,
    },
    deps,
  );
  if (!initRes.ok) {
    return initRes;
  }

  return {
    ok: true,
    value: {
      protoId: input.newProtoId,
      fromBlockId: input.fromBlockId,
      ...(matchedFamilyId === undefined ? {} : { familyId: matchedFamilyId }),
      version: matchedVersion,
      path: initRes.value.path,
      files: Object.keys(initRes.value.files).sort(),
    },
  };
}

export {
  listPrototypes,
  readPrototype,
  deletePrototype,
  writePrototypeFiles,
  writeStagedBlockFilesToDisk,
};
