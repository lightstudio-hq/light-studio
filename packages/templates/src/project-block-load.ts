/**
 * 站点根目录私有自定义板块加载与安全校验（ADR-0093 / D-280、D-281）。
 *
 * 特点：
 * - 严禁与任何官方随包板块重名（大小写不敏感比对 `officialBlockIds`）；
 * - 支持完整 `block.json` 或省略可推导摘要的简洁自定义清单，同时严校验声明的文件字节/摘要；
 * - 静态校验 HTML 禁用标签/危险属性/外网资源、CSS 禁 `@import` / 远程字体 / 外网 `url(...)`
 *   及 AST 作用域隔离可行性、`script.mjs` AST 安全围栏；
 * - 单块隔离：一个坏自定义板块只进入诊断列表，不影响官方板块及其他合法自定义板块使用。
 */

import {
  BlockClickActionSchema,
  BlockSlugSchema,
  ExactVersionSchema,
  PageKindSchema,
  isSafeExternalUrl,
  zSha256,
  type BlockResourceView,
  type Diagnostic,
  type Params,
  type ScopedSourceFile,
} from '@psb/core-schema';
import { parseFragment } from 'parse5';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';
import { z } from 'zod';

import { validatePreviewResources, type BlockBundle, type BlockRef } from './block-load.js';
import {
  BlockPreviewSchema,
  ContentRequirementsSchema,
  ParamsNodeSchema,
  RuntimeAssetsSchema,
  VariantHeaderSchema,
  validateBlockManifestStructure,
  validateParamsValue,
  type BlockManifest,
} from './block-manifest.js';
import { parseBlockContentMarkers } from './block-markers.js';
import { hasNestedInteractiveNode } from './block-render.js';
import { mergeParamsDefaults } from './block-resource-view.js';
import { decodeCssEscapes, decodedAtRuleName } from './css-values.js';
import { diagnostic } from './diagnostics.js';
import {
  BLOCK_MANIFEST_FILE,
  BLOCK_RESOURCE_MANIFEST_VERSION,
  BLOCK_RESOURCE_RENDER_CONTRACT_VERSION,
  ProvenanceSchema,
  SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS,
  SupportedBlockRenderContractVersionSchema,
  computeFileSha256,
  computeManifestDigest,
} from './family.js';
import { zNonEmptyLocalized } from './localized.js';
import { namespaceHtml } from './namespace-html.js';
import { scopeCss } from './scope-css.js';
import { validateCustomBlockScript } from './script-guard.js';
import { isWithinRoot, validateRelativePath, type ResourceSource } from './source.js';
import type { Result } from './types.js';

export interface ProjectBlockLoadOptions {
  readonly officialBlockIds: ReadonlySet<string>;
  readonly maxScriptBytes?: number;
}

export interface ProjectBlockCatalogEntry {
  readonly blockId: string;
  readonly version: string;
  readonly digest: string;
  readonly manifest: BlockManifest;
  readonly files: readonly ScopedSourceFile[];
  readonly hasScript: boolean;
}

export interface ProjectLoadedBlock {
  readonly bundle: BlockBundle;
  readonly manifestFile: { readonly path: string; readonly bytes: number; readonly sha256: string };
  readonly scriptSha256?: string;
}

export interface ProjectBlocksCatalog {
  readonly blocks: readonly ProjectBlockCatalogEntry[];
  readonly diagnostics: readonly Diagnostic[];
}

const ProjectDeclaredFileSchema = z
  .object({
    path: z.string().min(1),
    sha256: zSha256.optional(),
    bytes: z.number().int().positive().optional(),
  })
  .strict();

const ProjectInputSchema = z
  .object({
    name: BlockSlugSchema,
    type: z.enum(['collection', 'works', 'assets', 'text', 'links', 'context']),
    required: z.boolean(),
    role: z.enum(['content', 'decoration']),
    localizable: z.boolean(),
    expand: z.enum(['cover', 'members']).optional(),
    fields: z.array(BlockSlugSchema).optional(),
    richText: z.boolean().optional(),
  })
  .strict();

const ProjectVariantSchema = z
  .object({
    id: BlockSlugSchema,
    name: zNonEmptyLocalized,
    description: zNonEmptyLocalized.optional(),
    preview: BlockPreviewSchema.optional(),
    files: z
      .object({
        html: ProjectDeclaredFileSchema,
        css: ProjectDeclaredFileSchema,
        script: ProjectDeclaredFileSchema.optional(),
      })
      .strict(),
    paramsSchema: ParamsNodeSchema.optional(),
    contentRequirements: z.record(BlockSlugSchema, ContentRequirementsSchema).optional(),
    capabilities: z
      .object({ provides: z.array(z.enum(['site-navigation', 'site-footer'])) })
      .strict()
      .optional(),
    layoutBehavior: z
      .object({
        minHeight: z.string().optional(),
        sticky: z.boolean().optional(),
        horizontalScroll: z.boolean().optional(),
        viewportEffects: z.boolean().optional(),
        breakpoints: z.array(z.number().int()).optional(),
        adjacency: z.string().optional(),
      })
      .strict()
      .optional(),
    header: VariantHeaderSchema.optional(),
    defaultClickAction: BlockClickActionSchema.optional(),
    runtimeAssets: RuntimeAssetsSchema.optional(),
    fallback: z.string().min(1).nullable().optional(),
  })
  .strict();

const ProjectBlockManifestSchema = z
  .object({
    manifestVersion: z.literal(1),
    renderContractVersion: SupportedBlockRenderContractVersionSchema,
    id: BlockSlugSchema,
    version: ExactVersionSchema,
    styleFamilyId: BlockSlugSchema.optional(),
    familyVersion: ExactVersionSchema.optional(),
    name: zNonEmptyLocalized,
    description: zNonEmptyLocalized.optional(),
    category: BlockSlugSchema.optional(),
    provenance: ProvenanceSchema.optional(),
    preview: BlockPreviewSchema.optional(),
    pageKinds: z.array(PageKindSchema).min(1),
    inputs: z.array(ProjectInputSchema).default([]),
    fonts: z.array(z.object({ id: BlockSlugSchema }).strict()).default([]),
    variants: z.array(ProjectVariantSchema).min(1),
    digest: zSha256.optional(),
  })
  .strict();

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

function blockInvalid(
  manifestPath: string,
  blockId: string,
  field: string,
  reason: string,
): Diagnostic {
  return diagnostic({
    code: 'block.invalid_manifest',
    severity: 'error',
    params: { blockId, field, reason },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function blockResource(
  manifestPath: string,
  blockId: string,
  resource: string,
  reason: string,
): Diagnostic {
  return diagnostic({
    code: 'block.resource_invalid',
    severity: 'error',
    params: { blockId, resource, reason },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function blockVersion(
  manifestPath: string,
  blockId: string,
  found: number,
  supported: number,
): Diagnostic {
  return diagnostic({
    code: 'block.version_unsupported',
    severity: 'error',
    params: { blockId, found, supported },
    target: { kind: 'artifact', id: manifestPath },
  });
}

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function sortedNames(names: readonly string[]): string[] {
  return [...names].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function caseCollisions(names: readonly string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const name of names) {
    const key = name.toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(name);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => new Set(group).size > 1);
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

function hasForbiddenProtocolOrRemoteUrl(raw: string, allowSafeExternal: boolean): boolean {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.startsWith('#')) {
    return false;
  }
  if (/^\{\{[^}]+\}\}$/u.test(trimmed)) {
    return false;
  }
  const stripped = stripControlAndWhitespace(trimmed);
  if (stripped.startsWith('//')) {
    return true;
  }
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/u.exec(stripped);
  if (schemeMatch === null) {
    return false;
  }
  if (allowSafeExternal && isSafeExternalUrl(trimmed)) {
    return false;
  }
  return true;
}

function validateHtmlMarkers(html: string): boolean {
  const tokenRe = /\{\{(#|\/)links\.([a-z0-9._-]+)\}\}/g;
  const spans: Array<{ start: number; end: number }> = [];
  let current: { name: string; start: number; bodyStart: number } | null = null;
  for (const match of html.matchAll(tokenRe)) {
    const isClose = match[1] === '/';
    const name = match[2] ?? '';
    const start = match.index;
    const end = start + match[0].length;
    if (!isClose) {
      if (current !== null) return false;
      current = { name, start, bodyStart: end };
    } else {
      if (current === null || current.name !== name) return false;
      const body = html.slice(current.bodyStart, start);
      const stripped = body.replace(
        /\{\{(?:link\.(?:href|label|role)|(?:text|paragraphs|richtext)\.[a-z0-9._-]+|link\.[a-z0-9._-]+?(?:\.(?:label|href|role))?)\}\}/g,
        '',
      );
      if (stripped.includes('{{') || stripped.includes('}}')) return false;
      spans.push({ start: current.start, end });
      current = null;
    }
  }
  if (current !== null) return false;

  let masked = '';
  let cursor = 0;
  for (const span of spans) {
    masked += html.slice(cursor, span.start) + ' '.repeat(span.end - span.start);
    cursor = span.end;
  }
  masked += html.slice(cursor);
  const withoutNamed = masked.replace(
    /\{\{(?:(text|paragraphs|richtext)\.([a-z0-9._-]+)|link\.([a-z0-9._-]+?)(?:\.(label|href|role))?)\}\}/g,
    (marker) => ' '.repeat(marker.length),
  );
  if (withoutNamed.includes('{{')) {
    return parseBlockContentMarkers(withoutNamed) !== null;
  }
  return !withoutNamed.includes('}}');
}

interface HtmlNode {
  tagName?: string;
  attrs?: Array<{ name: string; prefix?: string; value: string }>;
  childNodes?: HtmlNode[];
  content?: HtmlNode;
}

function validateCustomHtml(
  manifestPath: string,
  blockId: string,
  resourcePath: string,
  html: string,
):
  | { readonly ok: true; readonly idMap: ReadonlyMap<string, string> }
  | { readonly ok: false; readonly diagnostic: Diagnostic } {
  const fragment = parseFragment(html) as unknown as HtmlNode;
  let failureReason: string | null = null;

  const inspect = (node: HtmlNode): void => {
    if (failureReason !== null) return;
    const tag = node.tagName?.toLowerCase();
    if (tag !== undefined && FORBIDDEN_HTML_TAGS.has(tag)) {
      failureReason = 'forbidden-html-tag';
      return;
    }
    for (const attr of node.attrs ?? []) {
      const name =
        attr.prefix !== undefined && attr.prefix !== ''
          ? `${attr.prefix}:${attr.name}`.toLowerCase()
          : attr.name.toLowerCase();
      if (/^on[a-z]+$/iu.test(name) || FORBIDDEN_HTML_ATTRS.has(name)) {
        failureReason = 'forbidden-html-attr';
        return;
      }
      if (
        name === 'src' ||
        name === 'poster' ||
        name === 'background' ||
        name === 'data' ||
        name === 'longdesc' ||
        name === 'cite'
      ) {
        if (hasForbiddenProtocolOrRemoteUrl(attr.value, false)) {
          failureReason = 'unsafe-html-url';
          return;
        }
      }
      if (name === 'ping') {
        const tokens = attr.value.trim().split(/\s+/u).filter(Boolean);
        if (tokens.some((token) => hasForbiddenProtocolOrRemoteUrl(token, false))) {
          failureReason = 'unsafe-html-url';
          return;
        }
      }
      if (name === 'href' || name === 'xlink:href') {
        const allowSafeExternal = tag === 'a' && name === 'href';
        if (hasForbiddenProtocolOrRemoteUrl(attr.value, allowSafeExternal)) {
          failureReason = 'unsafe-html-url';
          return;
        }
      }
      if (name === 'style') {
        try {
          const parsed = postcss.parse(`a{${attr.value}}`, { from: undefined });
          parsed.walkAtRules((atRule) => {
            if (failureReason !== null) return;
            const atName = decodedAtRuleName(atRule);
            if (atName === 'import') {
              failureReason = 'remote-import';
            } else if (atName === 'font-face') {
              failureReason = 'remote-font';
            }
          });
          parsed.walkDecls((decl) => {
            if (failureReason !== null) return;
            if (
              decodeCssEscapes(decl.prop).toLowerCase() === 'position' &&
              decodeCssEscapes(decl.value).trim().toLowerCase() === 'fixed'
            ) {
              failureReason = 'selector-global';
              return;
            }
            if (hasRemoteCssUrl(decl.value)) {
              failureReason = 'remote-url';
            }
          });
        } catch {
          failureReason = 'css-parse';
          return;
        }
      }
    }
    for (const child of node.childNodes ?? []) {
      inspect(child);
      if (failureReason !== null) return;
    }
    if (node.content !== undefined) {
      inspect(node.content);
    }
  };

  inspect(fragment);
  if (failureReason !== null) {
    return {
      ok: false,
      diagnostic: blockResource(manifestPath, blockId, resourcePath, failureReason),
    };
  }

  if (hasNestedInteractiveNode(fragment)) {
    return {
      ok: false,
      diagnostic: blockResource(manifestPath, blockId, resourcePath, 'nested-interactive'),
    };
  }

  if (!validateHtmlMarkers(html)) {
    return {
      ok: false,
      diagnostic: blockResource(manifestPath, blockId, resourcePath, 'invalid-markup'),
    };
  }

  const namespaced = namespaceHtml(html, {
    blockId,
    resource: resourcePath,
    instanceId: 'i-validate',
  });
  if (!namespaced.ok) {
    const reason = String(namespaced.diagnostics[0]?.params['reason'] ?? 'invalid-markup');
    return { ok: false, diagnostic: blockResource(manifestPath, blockId, resourcePath, reason) };
  }

  return { ok: true, idMap: namespaced.value.idMap };
}

function isAllowedCssUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.startsWith('#')) {
    return true;
  }
  return false;
}

function hasRemoteCssUrl(value: string): boolean {
  const parsed = valueParser(decodeCssEscapes(value));
  let unsafe = false;
  parsed.walk((node) => {
    if (node.type !== 'function') return;
    const fn = decodeCssEscapes(node.value).toLowerCase();
    if (fn === 'url') {
      const token = node.nodes[0];
      if (
        token === undefined ||
        (token.type !== 'word' && token.type !== 'string') ||
        node.nodes.length !== 1 ||
        !isAllowedCssUrl(decodeCssEscapes(token.value))
      ) {
        unsafe = true;
      }
      return false;
    }
    if (['image-set', '-webkit-image-set', 'image', 'src'].includes(fn)) {
      for (const child of node.nodes) {
        if (child.type === 'string' && !isAllowedCssUrl(decodeCssEscapes(child.value))) {
          unsafe = true;
        }
      }
    }
    return undefined;
  });
  return unsafe;
}

function validateCustomCss(
  manifestPath: string,
  blockId: string,
  resourcePath: string,
  css: string,
  idMap: ReadonlyMap<string, string>,
): Diagnostic | null {
  let root: postcss.Root;
  try {
    root = postcss.parse(css, { from: undefined });
  } catch {
    return blockResource(manifestPath, blockId, resourcePath, 'css-parse');
  }

  let cssProblem: string | null = null;
  root.walkAtRules((atRule) => {
    if (cssProblem !== null) return;
    const name = decodedAtRuleName(atRule);
    if (name === 'import') {
      cssProblem = 'remote-import';
    } else if (name === 'font-face') {
      cssProblem = 'remote-font';
    }
  });
  if (cssProblem !== null) {
    return blockResource(manifestPath, blockId, resourcePath, cssProblem);
  }

  root.walkDecls((decl) => {
    if (cssProblem !== null) return;
    if (hasRemoteCssUrl(decl.value)) {
      cssProblem = 'remote-url';
    }
  });
  if (cssProblem !== null) {
    return blockResource(manifestPath, blockId, resourcePath, cssProblem);
  }

  const scoped = scopeCss(css, {
    blockId,
    resource: resourcePath,
    instanceId: 'i-validate',
    idMap,
  });
  if (!scoped.ok) {
    const reason = String(scoped.diagnostics[0]?.params['reason'] ?? 'css-scope');
    return blockResource(manifestPath, blockId, resourcePath, reason);
  }
  return null;
}

function isOfficialConflict(blockId: string, officialBlockIds: ReadonlySet<string>): boolean {
  const target = blockId.toLowerCase();
  for (const official of officialBlockIds) {
    if (official.toLowerCase() === target) {
      return true;
    }
  }
  return false;
}

async function readDeclaredProjectFile(
  source: ResourceSource,
  rootPath: string,
  versionDir: string,
  manifestPath: string,
  blockId: string,
  declared: {
    readonly path: string;
    readonly sha256?: string | undefined;
    readonly bytes?: number | undefined;
  },
): Promise<Result<{ readonly bytes: Uint8Array; readonly sha256: string }>> {
  if (validateRelativePath(declared.path) !== null) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'invalid-path')],
    };
  }
  const fullPath = `${versionDir}/${declared.path}`;
  if (validateRelativePath(fullPath) !== null) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'invalid-path')],
    };
  }
  const fileStat = await source.statFile(fullPath);
  if (fileStat === null) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'missing')],
    };
  }
  if (fileStat !== 'file') {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'not-file')],
    };
  }
  const fileResolved = await source.realpath(fullPath);
  if (fileResolved === null || !isWithinRoot(rootPath, fileResolved)) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'escape')],
    };
  }
  const bytes = await source.readFile(fullPath);
  if (bytes === null) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'missing')],
    };
  }
  if (declared.bytes !== undefined && bytes.byteLength !== declared.bytes) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'bytes')],
    };
  }
  const actualSha = computeFileSha256(bytes);
  if (declared.sha256 !== undefined && actualSha !== declared.sha256) {
    return {
      ok: false,
      diagnostics: [blockResource(manifestPath, blockId, declared.path, 'sha256')],
    };
  }
  return { ok: true, value: { bytes, sha256: actualSha } };
}

async function readProjectBlockVariantsInternal(
  source: ResourceSource,
  ref: BlockRef,
  allVariants: boolean,
  options: ProjectBlockLoadOptions,
): Promise<Result<readonly ProjectLoadedBlock[]>> {
  const versionDir = `${ref.blockId}/${ref.version}`;
  const manifestRel = `${versionDir}/${BLOCK_MANIFEST_FILE}`;
  const targetId = `blocks/${manifestRel}`;

  if (isOfficialConflict(ref.blockId, options.officialBlockIds)) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'id', 'official-name-conflict')],
    };
  }

  const stat = await source.statFile(manifestRel);
  if (stat === null) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-missing')],
    };
  }
  if (stat !== 'file') {
    return {
      ok: false,
      diagnostics: [blockResource(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'not-file')],
    };
  }
  const rootPath = await source.rootPath();
  const resolved = await source.realpath(manifestRel);
  if (resolved === null || !isWithinRoot(rootPath, resolved)) {
    return {
      ok: false,
      diagnostics: [blockResource(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'escape')],
    };
  }
  const manifestBytes = await source.readFile(manifestRel);
  if (manifestBytes === null) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-missing')],
    };
  }
  const manifestText = decodeUtf8(manifestBytes);
  if (manifestText === null) {
    return {
      ok: false,
      diagnostics: [blockResource(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'encoding')],
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(manifestText.replace(/^\uFEFF/u, ''));
  } catch {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'block-json-parse')],
    };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, BLOCK_MANIFEST_FILE, 'schema')],
    };
  }

  const loose = raw as { manifestVersion?: unknown; renderContractVersion?: unknown };
  if (
    typeof loose.manifestVersion === 'number' &&
    loose.manifestVersion !== BLOCK_RESOURCE_MANIFEST_VERSION
  ) {
    return {
      ok: false,
      diagnostics: [
        blockVersion(targetId, ref.blockId, loose.manifestVersion, BLOCK_RESOURCE_MANIFEST_VERSION),
      ],
    };
  }
  if (
    typeof loose.renderContractVersion === 'number' &&
    !SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS.includes(loose.renderContractVersion as 3 | 4)
  ) {
    return {
      ok: false,
      diagnostics: [
        blockVersion(
          targetId,
          ref.blockId,
          loose.renderContractVersion,
          BLOCK_RESOURCE_RENDER_CONTRACT_VERSION,
        ),
      ],
    };
  }

  const parsed = ProjectBlockManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? '';
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, field || BLOCK_MANIFEST_FILE, 'schema')],
    };
  }
  const parsedManifest = parsed.data;

  if (parsedManifest.id !== ref.blockId) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'id', 'id-mismatch')],
    };
  }
  if (isOfficialConflict(parsedManifest.id, options.officialBlockIds)) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, parsedManifest.id, 'id', 'official-name-conflict')],
    };
  }
  if (parsedManifest.version !== ref.version) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'version', 'version-mismatch')],
    };
  }
  if (parsedManifest.fonts.length > 0) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'fonts', 'fonts-not-allowed')],
    };
  }
  if (parsedManifest.provenance !== undefined && parsedManifest.provenance.status !== 'approved') {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'provenance', 'provenance-rejected')],
    };
  }
  if (parsedManifest.digest !== undefined && parsedManifest.digest !== computeManifestDigest(raw)) {
    return {
      ok: false,
      diagnostics: [blockInvalid(targetId, ref.blockId, 'digest', 'digest-mismatch')],
    };
  }

  const normalizedVariants: BlockManifest['variants'] = [];
  const variantFileContents: Array<{
    readonly variantIndex: number;
    readonly html: string;
    readonly css: string;
    readonly script?: string;
    readonly scriptSha256?: string;
    readonly files: Array<{
      readonly path: string;
      readonly bytes: number;
      readonly sha256: string;
    }>;
  }> = [];

  for (let index = 0; index < parsedManifest.variants.length; index += 1) {
    const variant = parsedManifest.variants[index]!;
    const loadedFiles: Array<{
      readonly path: string;
      readonly bytes: number;
      readonly sha256: string;
    }> = [];

    const htmlRead = await readDeclaredProjectFile(
      source,
      rootPath,
      versionDir,
      targetId,
      ref.blockId,
      variant.files.html,
    );
    if (!htmlRead.ok) return htmlRead;
    const htmlText = decodeUtf8(htmlRead.value.bytes);
    if (htmlText === null) {
      return {
        ok: false,
        diagnostics: [blockResource(targetId, ref.blockId, variant.files.html.path, 'encoding')],
      };
    }
    const htmlChecked = validateCustomHtml(
      targetId,
      ref.blockId,
      variant.files.html.path,
      htmlText,
    );
    if (!htmlChecked.ok) {
      return { ok: false, diagnostics: [htmlChecked.diagnostic] };
    }
    loadedFiles.push({
      path: variant.files.html.path,
      bytes: htmlRead.value.bytes.byteLength,
      sha256: htmlRead.value.sha256,
    });

    const cssRead = await readDeclaredProjectFile(
      source,
      rootPath,
      versionDir,
      targetId,
      ref.blockId,
      variant.files.css,
    );
    if (!cssRead.ok) return cssRead;
    const cssText = decodeUtf8(cssRead.value.bytes);
    if (cssText === null) {
      return {
        ok: false,
        diagnostics: [blockResource(targetId, ref.blockId, variant.files.css.path, 'encoding')],
      };
    }
    const cssError = validateCustomCss(
      targetId,
      ref.blockId,
      variant.files.css.path,
      cssText,
      htmlChecked.idMap,
    );
    if (cssError !== null) {
      return { ok: false, diagnostics: [cssError] };
    }
    loadedFiles.push({
      path: variant.files.css.path,
      bytes: cssRead.value.bytes.byteLength,
      sha256: cssRead.value.sha256,
    });

    let scriptText: string | undefined;
    let scriptSha256: string | undefined;
    if (variant.files.script !== undefined) {
      const scriptRead = await readDeclaredProjectFile(
        source,
        rootPath,
        versionDir,
        targetId,
        ref.blockId,
        variant.files.script,
      );
      if (!scriptRead.ok) return scriptRead;
      const guarded = validateCustomBlockScript(
        scriptRead.value.bytes,
        options.maxScriptBytes === undefined ? {} : { maxBytes: options.maxScriptBytes },
      );
      if (!guarded.ok) {
        return {
          ok: false,
          diagnostics: guarded.violations.map((violation) =>
            blockResource(targetId, ref.blockId, variant.files.script!.path, violation.reason),
          ),
        };
      }
      scriptText = guarded.source;
      scriptSha256 = guarded.sha256;
      loadedFiles.push({
        path: variant.files.script.path,
        bytes: scriptRead.value.bytes.byteLength,
        sha256: scriptRead.value.sha256,
      });
    }

    normalizedVariants.push({
      id: variant.id,
      name: variant.name,
      ...(variant.description === undefined ? {} : { description: variant.description }),
      ...(variant.preview === undefined ? {} : { preview: variant.preview }),
      files: {
        html: {
          path: variant.files.html.path,
          bytes: htmlRead.value.bytes.byteLength,
          sha256: htmlRead.value.sha256,
        },
        css: {
          path: variant.files.css.path,
          bytes: cssRead.value.bytes.byteLength,
          sha256: cssRead.value.sha256,
        },
        ...(variant.files.script !== undefined && scriptSha256 !== undefined
          ? {
              script: {
                path: variant.files.script.path,
                bytes: loadedFiles.at(-1)!.bytes,
                sha256: scriptSha256,
              },
            }
          : {}),
      },
      ...(variant.paramsSchema === undefined ? {} : { paramsSchema: variant.paramsSchema }),
      ...(variant.contentRequirements === undefined
        ? {}
        : { contentRequirements: variant.contentRequirements }),
      ...(variant.capabilities === undefined ? {} : { capabilities: variant.capabilities }),
      ...(variant.layoutBehavior === undefined ? {} : { layoutBehavior: variant.layoutBehavior }),
      ...(variant.header === undefined ? {} : { header: variant.header }),
      ...(variant.defaultClickAction === undefined
        ? {}
        : { defaultClickAction: variant.defaultClickAction }),
      ...(variant.runtimeAssets === undefined ? {} : { runtimeAssets: [...variant.runtimeAssets] }),
      ...(variant.fallback === undefined ? {} : { fallback: variant.fallback }),
    });

    variantFileContents.push({
      variantIndex: index,
      html: htmlText,
      css: cssText,
      ...(scriptText === undefined ? {} : { script: scriptText }),
      ...(scriptSha256 === undefined ? {} : { scriptSha256 }),
      files: loadedFiles,
    });
  }

  const manifestSha256 = computeFileSha256(manifestBytes);
  const manifestWithoutDigest = {
    manifestVersion: 1 as const,
    renderContractVersion: parsedManifest.renderContractVersion,
    id: parsedManifest.id,
    version: parsedManifest.version,
    styleFamilyId: parsedManifest.styleFamilyId ?? 'project',
    familyVersion: parsedManifest.familyVersion ?? '1.0.0',
    name: parsedManifest.name,
    ...(parsedManifest.description === undefined
      ? {}
      : { description: parsedManifest.description }),
    category: parsedManifest.category ?? 'custom',
    provenance: parsedManifest.provenance ?? {
      status: 'approved' as const,
      archiveBatch: 'project-custom',
      archiveKey: `blocks/${parsedManifest.id}/${parsedManifest.version}`,
      sourceSha256: Object.fromEntries(
        variantFileContents.flatMap((entry) =>
          entry.files.map((file) => [file.path, file.sha256] as const),
        ),
      ),
    },
    ...(parsedManifest.preview === undefined ? {} : { preview: parsedManifest.preview }),
    pageKinds: parsedManifest.pageKinds,
    inputs: parsedManifest.inputs,
    fonts: [] as Array<{ id: string }>,
    variants: normalizedVariants,
  };

  const manifest: BlockManifest = {
    ...manifestWithoutDigest,
    digest: parsedManifest.digest ?? computeManifestDigest(manifestWithoutDigest),
  };

  const structural = validateBlockManifestStructure(manifest);
  if (structural.length > 0) {
    return {
      ok: false,
      diagnostics: structural.map((item) => ({
        ...item,
        target: { kind: 'artifact', id: targetId },
      })),
    };
  }

  const previewError = await validatePreviewResources(
    source,
    rootPath,
    versionDir,
    targetId,
    ref.blockId,
    [manifest.preview, ...manifest.variants.map((variant) => variant.preview)],
  );
  if (previewError !== null) {
    return { ok: false, diagnostics: [previewError] };
  }

  let selectedIndices = variantFileContents.map((entry) => entry.variantIndex);
  if (!allVariants) {
    if (manifest.variants.length > 1) {
      if (ref.variantId === undefined) {
        return {
          ok: false,
          diagnostics: [blockInvalid(targetId, ref.blockId, 'variants', 'variant-ambiguous')],
        };
      }
      const foundIndex = manifest.variants.findIndex((item) => item.id === ref.variantId);
      if (foundIndex === -1) {
        return {
          ok: false,
          diagnostics: [blockInvalid(targetId, ref.blockId, 'variants', 'variant-missing')],
        };
      }
      selectedIndices = [foundIndex];
    } else if (ref.variantId !== undefined && ref.variantId !== manifest.variants[0]?.id) {
      return {
        ok: false,
        diagnostics: [blockInvalid(targetId, ref.blockId, 'variants', 'variant-missing')],
      };
    }
  }

  const bundles: ProjectLoadedBlock[] = selectedIndices.map((variantIndex) => {
    const variant = manifest.variants[variantIndex]!;
    const content = variantFileContents[variantIndex]!;
    return {
      bundle: {
        manifest,
        variant,
        html: content.html,
        css: content.css,
        ...(content.script === undefined ? {} : { script: content.script }),
        files: content.files,
      },
      manifestFile: {
        path: BLOCK_MANIFEST_FILE,
        bytes: manifestBytes.byteLength,
        sha256: manifestSha256,
      },
      ...(content.scriptSha256 === undefined ? {} : { scriptSha256: content.scriptSha256 }),
    };
  });

  return { ok: true, value: bundles };
}

/** 加载站点内单个私有自定义板块（精确版本 + 变体）。 */
export async function loadProjectBlock(
  source: ResourceSource,
  ref: BlockRef,
  options: ProjectBlockLoadOptions,
): Promise<Result<ProjectLoadedBlock>> {
  try {
    const loaded = await readProjectBlockVariantsInternal(source, ref, false, options);
    if (!loaded.ok) return loaded;
    const first = loaded.value[0];
    if (first === undefined) {
      return {
        ok: false,
        diagnostics: [
          blockInvalid(
            `blocks/${ref.blockId}/${ref.version}/${BLOCK_MANIFEST_FILE}`,
            ref.blockId,
            'variants',
            'variant-missing',
          ),
        ],
      };
    }
    return { ok: true, value: first };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = message === 'escape' || message === 'not-file' ? message : 'io';
    return {
      ok: false,
      diagnostics: [
        blockResource(
          `blocks/${ref.blockId}/${ref.version}/${BLOCK_MANIFEST_FILE}`,
          ref.blockId,
          BLOCK_MANIFEST_FILE,
          reason,
        ),
      ],
    };
  }
}

/** 加载站点内单个私有自定义板块的全部变体。 */
export async function loadProjectBlockVariants(
  source: ResourceSource,
  ref: Omit<BlockRef, 'variantId'>,
  options: ProjectBlockLoadOptions,
): Promise<Result<readonly ProjectLoadedBlock[]>> {
  try {
    return await readProjectBlockVariantsInternal(source, ref, true, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = message === 'escape' || message === 'not-file' ? message : 'io';
    return {
      ok: false,
      diagnostics: [
        blockResource(
          `blocks/${ref.blockId}/${ref.version}/${BLOCK_MANIFEST_FILE}`,
          ref.blockId,
          BLOCK_MANIFEST_FILE,
          reason,
        ),
      ],
    };
  }
}

/**
 * 扫描站点根目录 `blocks/` 下的全部自定义板块，执行单块隔离校验：
 * 合法板块进入 `blocks[]`，非法或与官方重名板块进入 `diagnostics[]`，互不拖垮。
 */
export async function loadProjectBlocksCatalog(
  source: ResourceSource,
  options: ProjectBlockLoadOptions,
): Promise<ProjectBlocksCatalog> {
  const diagnostics: Diagnostic[] = [];
  const blocks: ProjectBlockCatalogEntry[] = [];

  let blockDirs: string[] | null;
  try {
    blockDirs = await source.listDir('');
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = message === 'escape' || message === 'not-file' ? message : 'io';
    return {
      blocks: [],
      diagnostics: [blockResource('blocks', 'blocks', 'blocks', reason)],
    };
  }

  if (blockDirs === null) {
    return { blocks: [], diagnostics: [] };
  }

  const visibleBlockDirs = sortedNames(blockDirs.filter((name) => !name.startsWith('.')));
  const collidedBlocks = new Set<string>();
  for (const group of caseCollisions(visibleBlockDirs)) {
    for (const name of group) collidedBlocks.add(name);
    diagnostics.push(
      blockInvalid('blocks', sortedNames(group).join(' | '), 'blocks', 'case-collision'),
    );
  }

  for (const blockId of visibleBlockDirs) {
    if (collidedBlocks.has(blockId)) continue;

    if (!BlockSlugSchema.safeParse(blockId).success) {
      diagnostics.push(blockInvalid(`blocks/${blockId}`, blockId, 'id', 'schema'));
      continue;
    }

    if (isOfficialConflict(blockId, options.officialBlockIds)) {
      diagnostics.push(blockInvalid(`blocks/${blockId}`, blockId, 'id', 'official-name-conflict'));
      continue;
    }

    let dirStat: 'file' | 'directory' | 'other' | null;
    try {
      dirStat = await source.statFile(blockId);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      diagnostics.push(
        blockResource(
          `blocks/${blockId}`,
          blockId,
          blockId,
          message === 'escape' || message === 'not-file' ? message : 'io',
        ),
      );
      continue;
    }
    if (dirStat !== 'directory') {
      diagnostics.push(blockResource(`blocks/${blockId}`, blockId, blockId, 'not-file'));
      continue;
    }

    let versionDirs: string[];
    try {
      versionDirs = sortedNames(
        ((await source.listDir(blockId)) ?? []).filter((name) => !name.startsWith('.')),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      diagnostics.push(
        blockResource(
          `blocks/${blockId}`,
          blockId,
          blockId,
          message === 'escape' || message === 'not-file' ? message : 'io',
        ),
      );
      continue;
    }

    const collidedVersions = new Set<string>();
    for (const group of caseCollisions(versionDirs)) {
      for (const name of group) collidedVersions.add(name);
      diagnostics.push(
        blockInvalid(`blocks/${blockId}`, blockId, `blocks/${blockId}`, 'case-collision'),
      );
    }

    for (const version of versionDirs) {
      if (collidedVersions.has(version)) continue;
      if (!ExactVersionSchema.safeParse(version).success) {
        diagnostics.push(
          blockInvalid(`blocks/${blockId}/${version}`, blockId, 'version', 'schema'),
        );
        continue;
      }

      const loaded = await loadProjectBlockVariants(source, { blockId, version }, options);
      if (!loaded.ok) {
        diagnostics.push(...loaded.diagnostics);
        continue;
      }

      const first = loaded.value[0];
      if (first === undefined) continue;

      const fileMap = new Map<string, ScopedSourceFile>();
      fileMap.set(`blocks/${blockId}/${version}/${first.manifestFile.path}`, {
        path: `blocks/${blockId}/${version}/${first.manifestFile.path}`,
        scope: 'templates',
        sha256: first.manifestFile.sha256,
      });
      for (const variantBundle of loaded.value) {
        for (const file of variantBundle.bundle.files) {
          const path = `blocks/${blockId}/${version}/${file.path}`;
          fileMap.set(path, { path, scope: 'templates', sha256: file.sha256 });
        }
      }

      blocks.push({
        blockId,
        version,
        digest: first.bundle.manifest.digest,
        manifest: first.bundle.manifest,
        files: [...fileMap.values()].sort((left, right) =>
          left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
        ),
        hasScript: loaded.value.some((item) => item.bundle.script !== undefined),
      });
    }
  }

  return { blocks, diagnostics };
}

/** 将已加载的站点自定义板块变体投影为 `compose` 可消费的只读 `BlockResourceView`。 */
export function projectBlockResourceView(loaded: ProjectLoadedBlock): BlockResourceView {
  const { manifest, variant } = loaded.bundle;
  const schema = structuredClone(variant.paramsSchema);
  const files: ScopedSourceFile[] = [
    {
      path: `blocks/${manifest.id}/${manifest.version}/${loaded.manifestFile.path}`,
      sha256: loaded.manifestFile.sha256,
      scope: 'templates',
    },
    ...loaded.bundle.files.map((file) => ({
      path: `blocks/${manifest.id}/${manifest.version}/${file.path}`,
      sha256: file.sha256,
      scope: 'templates' as const,
    })),
  ];
  return {
    origin: 'project',
    blockId: manifest.id,
    blockVersion: manifest.version,
    variantId: variant.id,
    styleFamilyId: manifest.styleFamilyId,
    familyVersion: manifest.familyVersion,
    digest: manifest.digest,
    adapterVersion: 'project-custom-v1',
    admission: 'production-approved',
    pageKinds: [...manifest.pageKinds],
    inputs: structuredClone(manifest.inputs),
    contentRequirements: structuredClone(variant.contentRequirements ?? {}),
    ...(variant.header === undefined ? {} : { header: structuredClone(variant.header) }),
    ...(variant.defaultClickAction === undefined
      ? {}
      : { defaultClickAction: variant.defaultClickAction }),
    ...(variant.runtimeAssets === undefined ? {} : { runtimeAssets: [...variant.runtimeAssets] }),
    files,
    resolveParams(params: Params) {
      if (schema === undefined) {
        return Object.keys(params).length === 0
          ? { ok: true, value: {} }
          : { ok: false, fields: Object.keys(params) };
      }
      if (schema.type !== 'object' || !validateParamsValue(schema, params)) {
        return { ok: false, fields: ['$'] };
      }
      return { ok: true, value: mergeParamsDefaults(schema, params) as Params };
    },
  };
}
