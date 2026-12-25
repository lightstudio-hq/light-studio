/**
 * `psb mcp` 四层渐进板块发现（L0–L2）与自定义板块审计工具集（Track 1E）。
 */

import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { extname, join } from 'node:path';

import { createBlockPageView, createBlockSourceSnapshot, resolvePageBlocks } from '@psb/compose';
import {
  PageKindSchema,
  type Asset,
  type AssetArtifactFile,
  type Binding,
  type BlockResourceView,
  type Collection,
  type PageKind,
  type PageV2,
  type ProjectV2,
  type SiteTheme,
  type Work,
} from '@psb/core-schema';
import { LOCALES, isSupportedLocale } from '@psb/i18n';
import { sha256Hex } from '@psb/media';
import {
  createProjectBlocksReader,
  isPathWithinRoot,
  isProjectRoot,
  isValidPrototypeId,
  publicDirPath,
  readPrototype,
} from '@psb/project-io';
import { renderBlockPage, type BlockOutputFile, type BlockRenderBundle } from '@psb/site-runtime';
import {
  MAX_CUSTOM_BLOCK_SCRIPT_BYTES,
  blockResourceView,
  buildThemeTokensCss,
  buildThemeTokensSnapshot,
  inspectCssScope,
  loadBlock,
  loadProjectBlock,
  loadProjectBlocksCatalog,
  loadStyleFamily,
  projectBlockResourceView,
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  validateCustomBlockScript,
  type BlockBundle,
  type BlockManifest,
  type FamilyTokensSnapshotInput,
} from '@psb/templates';

import {
  collectOfficialBlockIds,
  createNodeResourceSource,
  loadBlockSource,
  loadRuntimeVendors,
} from '../../block-source.js';
import { readBlockProject } from '../../project.js';
import { resolveVisualCaptureProvider } from '../../visual-audit/capture.js';
import {
  NO_CAPTURE_BACKEND_GUIDANCE,
  evaluateThemeContrastAlerts,
  evaluateVisualAudit,
  type VisualContrastAlert,
} from '../../visual-audit/metrics.js';
import {
  STANDARD_AUDIT_VIEWPORTS,
  type VisualCaptureRequest,
  type VisualCaptureViewport,
  type VisualPreviewTone,
} from '../../visual-audit/types.js';
import {
  discoverBlocks,
  inspectBlockDetail,
  resolveProductionStyleFamilyRoots,
  searchBlocksCatalog,
} from '../catalog.js';
import {
  assertNoServerRootOverride,
  effectiveDeps,
  errorResult,
  isRecord,
  isServerMode,
  okResult,
  redactHostPath,
  richOkResult,
  schemaValidationErrorResult,
  targetRootOf,
  type McpRichContentItem,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function handleSearchBlocksCatalog(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  let pageKind: PageKind | undefined;
  if (args['pageKind'] !== undefined) {
    const parsed = PageKindSchema.safeParse(args['pageKind']);
    if (!parsed.success) {
      return schemaValidationErrorResult('无效的 pageKind', parsed.error.issues);
    }
    pageKind = parsed.data;
  }

  const originRaw = args['origin'];
  const origin =
    originRaw === 'design' || originRaw === 'project' || originRaw === 'all' ? originRaw : 'all';

  const result = await searchBlocksCatalog({
    root,
    deps: effectiveDeps(ctx.deps),
    ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
    ...(pageKind === undefined ? {} : { pageKind }),
    ...(typeof args['category'] === 'string' ? { category: args['category'] } : {}),
    ...(typeof args['familyId'] === 'string' ? { familyId: args['familyId'] } : {}),
    origin,
    ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
  });

  return okResult(result);
}

async function handleDiscoverBlocks(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  let pageKind: PageKind | undefined;
  if (args['pageKind'] !== undefined) {
    const parsed = PageKindSchema.safeParse(args['pageKind']);
    if (!parsed.success) {
      return schemaValidationErrorResult('无效的 pageKind', parsed.error.issues);
    }
    pageKind = parsed.data;
  }

  const orientationRaw = args['orientation'];
  const orientation =
    orientationRaw === 'any' ||
    orientationRaw === 'landscape' ||
    orientationRaw === 'portrait' ||
    orientationRaw === 'square' ||
    orientationRaw === 'wide'
      ? orientationRaw
      : undefined;

  const densityRaw = args['density'];
  const density =
    densityRaw === 'airy' || densityRaw === 'balanced' || densityRaw === 'dense'
      ? densityRaw
      : undefined;

  const originRaw = args['origin'];
  const origin =
    originRaw === 'design' || originRaw === 'project' || originRaw === 'all' ? originRaw : 'all';

  const result = await discoverBlocks({
    root,
    deps: effectiveDeps(ctx.deps),
    ...(typeof args['query'] === 'string' ? { query: args['query'] } : {}),
    ...(pageKind === undefined ? {} : { pageKind }),
    ...(typeof args['category'] === 'string' ? { category: args['category'] } : {}),
    ...(typeof args['familyId'] === 'string' ? { familyId: args['familyId'] } : {}),
    ...(typeof args['photoCount'] === 'number' ? { photoCount: args['photoCount'] } : {}),
    ...(orientation === undefined ? {} : { orientation }),
    ...(density === undefined ? {} : { density }),
    ...(typeof args['mood'] === 'string' ? { mood: args['mood'] } : {}),
    origin,
    ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
  });

  const payload = {
    totalOfficialBlocks: result.totalOfficialBlocks,
    matchedCount: result.matchedCount,
    returnedCount: result.items.length,
    items: result.items,
  };

  return richOkResult(
    [
      { type: 'text', text: JSON.stringify(payload, null, 2) },
      {
        type: 'resource_link',
        uri: 'psb://catalog/taxonomy',
        name: 'L0 官方板块分类树',
        description: '查看完整 23 个板块品类与数量统计',
        mimeType: 'application/json',
      },
      {
        type: 'resource_link',
        uri: 'psb://catalog/official-blocks',
        name: '官方板块目录索引',
        description: '查看全部官方及站点私有板块完整清单',
        mimeType: 'application/json',
      },
    ],
    payload,
  );
}

async function handleInspectBlock(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const blockId = typeof args['blockId'] === 'string' ? args['blockId'].trim() : '';
  if (blockId === '') {
    return errorResult('psb_inspect_block 必须提供 blockId');
  }

  const originRaw = args['origin'];
  const origin = originRaw === 'design' || originRaw === 'project' ? originRaw : undefined;

  const detail = await inspectBlockDetail({
    root,
    deps: effectiveDeps(ctx.deps),
    blockId,
    ...(typeof args['familyId'] === 'string' && args['familyId'].trim() !== ''
      ? { familyId: args['familyId'].trim() }
      : {}),
    ...(typeof args['version'] === 'string' && args['version'].trim() !== ''
      ? { version: args['version'].trim() }
      : {}),
    ...(typeof args['variantId'] === 'string' && args['variantId'].trim() !== ''
      ? { variantId: args['variantId'].trim() }
      : {}),
    ...(origin === undefined ? {} : { origin }),
  });

  if (detail === null) {
    return errorResult(`未找到目标板块：${blockId}`);
  }

  const summary = {
    origin: detail.origin,
    family: detail.family,
    manifest: {
      id: detail.manifest.id,
      version: detail.manifest.version,
      styleFamilyId: detail.manifest.styleFamilyId,
      familyVersion: detail.manifest.familyVersion,
      category: detail.manifest.category,
      name: detail.manifest.name,
      ...(detail.manifest.description === undefined
        ? {}
        : { description: detail.manifest.description }),
      pageKinds: detail.manifest.pageKinds,
      inputs: detail.manifest.inputs,
    },
    variants: detail.variants,
    previewTones: [
      ...(detail.previews.darkWebpBase64 === undefined ? [] : ['dark']),
      ...(detail.previews.lightWebpBase64 === undefined ? [] : ['light']),
    ],
  };

  const content: McpRichContentItem[] = [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
  if (detail.previews.darkWebpBase64 !== undefined) {
    content.push({
      type: 'image',
      data: detail.previews.darkWebpBase64,
      mimeType: 'image/webp',
    });
  }
  if (detail.previews.lightWebpBase64 !== undefined) {
    content.push({
      type: 'image',
      data: detail.previews.lightWebpBase64,
      mimeType: 'image/webp',
    });
  }

  return richOkResult(content, summary);
}

function decodeUtf8OrNull(bytes: Uint8Array | null): string | null {
  if (bytes === null) {
    return null;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function handleCustomBlockStudio(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  const action = args['action'];
  if (action !== 'list' && action !== 'read' && action !== 'audit') {
    return errorResult('action 必须是 list | read | audit');
  }

  const deps = effectiveDeps(ctx.deps);
  const familyRoots = resolveProductionStyleFamilyRoots(deps);
  const officialBlockIds = await collectOfficialBlockIds(familyRoots);

  if (action === 'list') {
    if (!existsSync(join(root, 'blocks'))) {
      return okResult({ root, blocks: [], diagnostics: [] });
    }
    const reader = createProjectBlocksReader(root);
    const catalog = await loadProjectBlocksCatalog(reader, { officialBlockIds });
    return okResult({
      root,
      blocks: catalog.blocks.map((b) => ({
        blockId: b.blockId,
        version: b.version,
        digest: b.digest,
        category: b.manifest.category,
        pageKinds: b.manifest.pageKinds,
        name: b.manifest.name,
        hasScript: b.hasScript,
        variants: b.manifest.variants.map((v) => v.id),
      })),
      diagnostics: catalog.diagnostics,
    });
  }

  const inlineCss = typeof args['css'] === 'string' ? args['css'] : undefined;
  const inlineScript = typeof args['script'] === 'string' ? args['script'] : undefined;
  const maxInlineCssBytes = 128 * 1024;

  if (action === 'audit' && (inlineCss !== undefined || inlineScript !== undefined)) {
    if (inlineCss !== undefined && Buffer.byteLength(inlineCss, 'utf8') > maxInlineCssBytes) {
      return errorResult(`内联 css 大小超过上限（${String(maxInlineCssBytes)} 字节）`);
    }
    if (
      inlineScript !== undefined &&
      Buffer.byteLength(inlineScript, 'utf8') > MAX_CUSTOM_BLOCK_SCRIPT_BYTES
    ) {
      return errorResult(
        `内联 script 大小超过上限（${String(MAX_CUSTOM_BLOCK_SCRIPT_BYTES)} 字节）`,
      );
    }
    const cssAudit =
      inlineCss === undefined ? null : inspectCssScope(inlineCss, { allowFontFace: false });
    const scriptAudit = inlineScript === undefined ? null : validateCustomBlockScript(inlineScript);

    const passed = (cssAudit === null || cssAudit.ok) && (scriptAudit === null || scriptAudit.ok);

    return okResult({
      mode: 'inline-audit',
      passed,
      cssAudit:
        cssAudit === null
          ? null
          : {
              ok: cssAudit.ok,
              diagnostics: cssAudit.diagnostics,
            },
      scriptAudit:
        scriptAudit === null
          ? null
          : {
              ok: scriptAudit.ok,
              violations: scriptAudit.ok ? [] : scriptAudit.violations,
            },
    });
  }

  const blockId = typeof args['blockId'] === 'string' ? args['blockId'].trim() : '';
  if (blockId === '') {
    return errorResult(`${action} 操作必须提供 blockId`);
  }

  if (!existsSync(join(root, 'blocks'))) {
    return errorResult(`站点缺少 blocks/ 目录：${root}`);
  }

  const reader = createProjectBlocksReader(root);
  let version = typeof args['version'] === 'string' ? args['version'].trim() : '';
  if (version === '') {
    const versions = (await reader.listDir(blockId)) ?? [];
    if (versions.length === 0) {
      return errorResult(`未找到自定义板块目录：blocks/${blockId}`);
    }
    version = versions[0]!;
  }

  const manifestBytes = await reader.readFile(`${blockId}/${version}/block.json`);
  const manifestText = decodeUtf8OrNull(manifestBytes);
  let parsedManifest: Record<string, unknown> | null = null;
  if (manifestText !== null) {
    try {
      parsedManifest = JSON.parse(manifestText.replace(/^\uFEFF/u, '')) as Record<string, unknown>;
    } catch {
      parsedManifest = null;
    }
  }

  const variantId = typeof args['variantId'] === 'string' ? args['variantId'].trim() : undefined;
  const loaded = await loadProjectBlock(
    reader,
    {
      blockId,
      version,
      ...(variantId === undefined ? {} : { variantId }),
    },
    { officialBlockIds },
  );

  let htmlPath = 'index.html';
  let cssPath = 'style.css';
  let scriptPath: string | undefined = 'script.mjs';

  if (parsedManifest !== null && Array.isArray(parsedManifest['variants'])) {
    const variants = parsedManifest['variants'] as Array<Record<string, unknown>>;
    const chosenVariant =
      (variantId === undefined ? variants[0] : variants.find((v) => v['id'] === variantId)) ??
      variants[0];
    const files = chosenVariant?.['files'] as Record<string, { path?: string }> | undefined;
    if (typeof files?.['html']?.path === 'string') htmlPath = files['html'].path;
    if (typeof files?.['css']?.path === 'string') cssPath = files['css'].path;
    scriptPath = typeof files?.['script']?.path === 'string' ? files['script'].path : undefined;
  }

  const htmlText = decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${htmlPath}`));
  const cssText = decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${cssPath}`));
  const scriptText =
    scriptPath === undefined
      ? null
      : decodeUtf8OrNull(await reader.readFile(`${blockId}/${version}/${scriptPath}`));

  if (action === 'read') {
    return okResult({
      blockId,
      version,
      loadOk: loaded.ok,
      diagnostics: loaded.ok ? [] : loaded.diagnostics,
      manifest: loaded.ok ? loaded.value.bundle.manifest : parsedManifest,
      files: {
        html: htmlText,
        css: cssText,
        ...(scriptText === null ? {} : { script: scriptText }),
      },
    });
  }

  const cssAudit = cssText === null ? null : inspectCssScope(cssText, { allowFontFace: false });
  const scriptAudit = scriptText === null ? null : validateCustomBlockScript(scriptText);

  const passed =
    loaded.ok && (cssAudit === null || cssAudit.ok) && (scriptAudit === null || scriptAudit.ok);

  return okResult({
    mode: 'block-audit',
    blockId,
    version,
    passed,
    manifestDiagnostics: loaded.ok ? [] : loaded.diagnostics,
    cssAudit:
      cssAudit === null
        ? null
        : {
            ok: cssAudit.ok,
            diagnostics: cssAudit.diagnostics,
          },
    scriptAudit:
      scriptAudit === null
        ? null
        : {
            ok: scriptAudit.ok,
            violations: scriptAudit.ok ? [] : scriptAudit.violations,
          },
  });
}

const AUDIT_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

// 2x2 最小合法 WebP 占位像素图，用于无站点素材时的纯内存板块预览自审（零磁盘临时文件）。
const TINY_SAMPLE_WEBP_BYTES = new Uint8Array(
  Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAQAcJaQAA3AA/v3AgAA=', 'base64'),
);

interface LocaleGapEntry {
  readonly scope: string;
  readonly missingLocales: readonly string[];
}

interface LocaleGapSummary {
  readonly checked: boolean;
  readonly expectedLocales: readonly string[];
  readonly missingSiteLocales: readonly string[];
  readonly itemGaps: readonly LocaleGapEntry[];
}

function collectLocalizedMapGaps(
  map: Readonly<Record<string, unknown>> | undefined,
  requiredLocales: readonly string[],
): readonly string[] {
  if (map === undefined) {
    return [...requiredLocales];
  }
  const missing: string[] = [];
  for (const loc of requiredLocales) {
    const val = map[loc];
    if (typeof val !== 'string' || val.trim() === '') {
      missing.push(loc);
    }
  }
  return missing;
}

function buildThemeForTone(
  baseTheme: SiteTheme | undefined,
  tone: VisualPreviewTone | undefined,
  familyId?: string,
): SiteTheme {
  const isSoftMinimal = familyId === 'soft-minimal';
  const defaultPalette = tone === 'light' ? (isSoftMinimal ? 'pure' : 'paper') : 'darkroom';
  return {
    palette: tone === undefined ? (baseTheme?.palette ?? defaultPalette) : defaultPalette,
    fontPair: baseTheme?.fontPair ?? (isSoftMinimal ? 'sans-modern' : 'serif-editorial'),
    radiusTier: baseTheme?.radiusTier ?? (isSoftMinimal ? 'soft' : 'sharp'),
    buttonKit: baseTheme?.buttonKit ?? (isSoftMinimal ? 'editorial-pill' : 'minimal-rail'),
    scalePreset: baseTheme?.scalePreset ?? 'standard',
  };
}

async function startInMemoryPreviewServer(
  files: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly contentType: string }>,
): Promise<{ readonly url: string; close(): Promise<void> }> {
  const server: HttpServer = createHttpServer((req, res) => {
    const rawPath = (req.url ?? '/').split('?')[0] ?? '/';
    const rel = rawPath === '/' ? 'index.html' : rawPath.replace(/^\/+/u, '');
    const asset = files.get(rel);
    if (asset === undefined) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'content-type': asset.contentType,
      'content-length': String(asset.bytes.byteLength),
      'cache-control': 'no-store',
    });
    res.end(asset.bytes);
  });
  const port = await new Promise<number>((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });
  return {
    url: `http://127.0.0.1:${String(port)}/index.html`,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

async function readSafePublicAssetBytes(
  root: string,
  relAssetPath: string,
): Promise<Uint8Array | null> {
  const normalized = relAssetPath.replaceAll('\\', '/').replace(/^\/+/u, '');
  if (/(?:^|\/)originals(?:\/|$)/u.test(normalized) || normalized.includes('..')) {
    return null;
  }
  const publicDir = publicDirPath(root);
  try {
    const publicReal = await realpath(publicDir);
    const fileReal = await realpath(join(root, normalized));
    if (!isPathWithinRoot(publicReal, fileReal)) {
      return null;
    }
    return new Uint8Array(await readFile(fileReal));
  } catch {
    return null;
  }
}

function resolveAuditViewports(
  rawViewports: unknown,
  tone: VisualPreviewTone | undefined,
):
  | { readonly ok: true; readonly viewports: readonly VisualCaptureViewport[] }
  | { readonly ok: false; readonly message: string } {
  if (rawViewports === undefined) {
    return {
      ok: true,
      viewports: STANDARD_AUDIT_VIEWPORTS.map((vp) => (tone === undefined ? vp : { ...vp, tone })),
    };
  }
  if (!Array.isArray(rawViewports) || rawViewports.length === 0) {
    return { ok: false, message: 'viewports 必须是非空数组（desktop / mobile）' };
  }
  const out: VisualCaptureViewport[] = [];
  for (const item of rawViewports) {
    if (item !== 'desktop' && item !== 'mobile') {
      return { ok: false, message: `无效的 viewport 名称：${String(item)}` };
    }
    const base = STANDARD_AUDIT_VIEWPORTS.find((vp) => vp.name === item)!;
    out.push(tone === undefined ? base : { ...base, tone });
  }
  return { ok: true, viewports: out };
}

function escapeHtmlAttr(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildPrototypeAuditHtml(options: {
  readonly title: string;
  readonly fragmentHtml: string;
  readonly styleCss: string;
  readonly dataJsonText?: string;
  readonly theme: SiteTheme;
  readonly hasExternalScript: boolean;
  readonly locale: string;
}): string {
  let renderedFragment = options.fragmentHtml;
  if (options.dataJsonText !== undefined && options.dataJsonText.trim().length > 0) {
    try {
      const parsed = JSON.parse(options.dataJsonText) as unknown;
      if (isRecord(parsed)) {
        const textMap = isRecord(parsed['text']) ? parsed['text'] : parsed;
        for (const [key, val] of Object.entries(textMap)) {
          if (typeof val === 'string') {
            renderedFragment = renderedFragment.replaceAll(`{{text.${key}}}`, escapeHtmlAttr(val));
          } else if (isRecord(val)) {
            const locVal = val[options.locale] ?? val['zh-CN'] ?? Object.values(val)[0];
            if (typeof locVal === 'string') {
              renderedFragment = renderedFragment.replaceAll(
                `{{text.${key}}}`,
                escapeHtmlAttr(locVal),
              );
            }
          }
        }
      }
    } catch {
      // 忽略非法 data.json，保留原始占位符供视觉检查暴露。
    }
  }
  const safeFragment = sanitizePrototypeFragmentHtml(renderedFragment);
  const safeStyleCss = sanitizePrototypeCss(options.styleCss);
  const tokensCss = buildThemeTokensCss(options.theme);
  const csp =
    "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
  return (
    '<!doctype html>\n<html lang="' +
    escapeHtmlAttr(options.locale) +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    escapeHtmlAttr(csp) +
    '"><title>' +
    escapeHtmlAttr(options.title) +
    '</title><style>' +
    tokensCss +
    '\nbody{margin:0;background:var(--psb-bg,#0b0c0e);color:var(--psb-ink,#f0eee6);font-family:var(--psb-font-body,system-ui,sans-serif);}\n' +
    safeStyleCss +
    '</style></head><body><main id="psb-main">' +
    safeFragment +
    '</main>' +
    (options.hasExternalScript ? '<script type="module" src="script.mjs"></script>' : '') +
    '</body></html>'
  );
}

async function resolveFirstVariantId(
  readManifestBytes: () => Promise<Uint8Array | null>,
  explicitVariantId: string | undefined,
): Promise<string | undefined> {
  if (explicitVariantId !== undefined && explicitVariantId.length > 0) {
    return explicitVariantId;
  }
  const raw = await readManifestBytes();
  if (raw === null) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw).replace(/^\uFEFF/u, '')) as {
      variants?: Array<{ id?: unknown }>;
    };
    const first = parsed.variants?.[0]?.id;
    return typeof first === 'string' && first.length > 0 ? first : undefined;
  } catch {
    return undefined;
  }
}

async function handlePreviewAndAudit(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const rootGuard = assertNoServerRootOverride(ctx, args);
  if (rootGuard !== null) {
    return rootGuard;
  }

  const targetKind = args['target'];
  if (
    targetKind !== 'page' &&
    targetKind !== 'block' &&
    targetKind !== 'prototype' &&
    targetKind !== 'html'
  ) {
    return errorResult('target 必须是 page | block | prototype | html');
  }

  const toneRaw = args['tone'];
  if (toneRaw !== undefined && toneRaw !== 'dark' && toneRaw !== 'light') {
    return errorResult('tone 必须是 dark | light');
  }
  const tone: VisualPreviewTone | undefined = toneRaw;

  const vpResolved = resolveAuditViewports(args['viewports'], tone);
  if (!vpResolved.ok) {
    return errorResult(vpResolved.message);
  }

  const root = targetRootOf(ctx, args);
  const deps = effectiveDeps(ctx.deps);
  const requestedLocale =
    typeof args['locale'] === 'string' && args['locale'].trim().length > 0
      ? args['locale'].trim()
      : undefined;

  let captureRequest: VisualCaptureRequest;
  let effectiveLocale = requestedLocale ?? 'zh-CN';
  let localeGaps: LocaleGapSummary = {
    checked: false,
    expectedLocales: [...LOCALES],
    missingSiteLocales: [],
    itemGaps: [],
  };
  let extraContrastAlerts: readonly VisualContrastAlert[] = [];
  let previewServer: { readonly url: string; close(): Promise<void> } | null = null;
  let targetMeta: Record<string, unknown> = { target: targetKind };

  try {
    if (targetKind === 'html') {
      const html = typeof args['html'] === 'string' ? args['html'] : '';
      if (html.trim().length === 0) {
        return errorResult('target=html 时必须提供非空 html 字符串');
      }
      if (Buffer.byteLength(html, 'utf8') > 512 * 1024) {
        return errorResult('target=html 的 html 字节数超过 512 KiB 安全上限');
      }
      captureRequest = {
        target: {
          kind: 'html',
          html,
          csp: "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; script-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'",
        },
        viewports: vpResolved.viewports,
        format: 'webp',
        quality: 82,
      };
    } else if (targetKind === 'prototype') {
      const protoId = typeof args['protoId'] === 'string' ? args['protoId'].trim() : '';
      if (!isValidPrototypeId(protoId)) {
        return errorResult('target=prototype 必须提供合法 protoId');
      }
      let workspace;
      try {
        workspace = await readPrototype(root, protoId);
      } catch (error: unknown) {
        return errorResult(
          redactHostPath(
            `读取交互原型失败：${error instanceof Error ? error.message : String(error)}`,
            ctx,
          ),
        );
      }
      if (workspace === null) {
        return errorResult(redactHostPath(`未找到交互原型：${protoId}`, ctx));
      }
      const projectDoc = await readBlockProject(root).catch(() => null);
      const baseTheme =
        projectDoc !== null && projectDoc.ok ? projectDoc.value.site.theme : undefined;
      const effectiveTheme = buildThemeForTone(baseTheme, tone ?? workspace.manifest.tone);
      const snapshotTokens = buildThemeTokensSnapshot(effectiveTheme);
      extraContrastAlerts = evaluateThemeContrastAlerts(snapshotTokens.cssVariables);

      const itemGaps: LocaleGapEntry[] = [];
      const dataText = workspace.files['data.json'];
      if (dataText !== undefined) {
        try {
          const parsedData = JSON.parse(dataText) as unknown;
          if (isRecord(parsedData)) {
            const textObj = isRecord(parsedData['text']) ? parsedData['text'] : parsedData;
            for (const [k, v] of Object.entries(textObj)) {
              if (isRecord(v) && Object.keys(v).some((loc) => isSupportedLocale(loc))) {
                const missing = collectLocalizedMapGaps(v, LOCALES);
                if (missing.length > 0) {
                  itemGaps.push({ scope: `data.json:${k}`, missingLocales: missing });
                }
              }
            }
          }
        } catch {
          // ignore malformed data.json
        }
      }
      localeGaps = {
        checked: true,
        expectedLocales: [...LOCALES],
        missingSiteLocales:
          projectDoc !== null && projectDoc.ok
            ? LOCALES.filter((loc) => !projectDoc.value.site.locales.includes(loc))
            : [],
        itemGaps,
      };

      const scriptSource = workspace.files['script.mjs'];
      const hasScript =
        typeof scriptSource === 'string' &&
        scriptSource.trim().length > 0 &&
        validateCustomBlockScript(scriptSource).ok;
      const htmlDoc = buildPrototypeAuditHtml({
        title: workspace.manifest.title,
        fragmentHtml: workspace.files['fragment.html'] ?? '',
        styleCss: workspace.files['style.css'] ?? '',
        ...(dataText === undefined ? {} : { dataJsonText: dataText }),
        theme: effectiveTheme,
        hasExternalScript: hasScript,
        locale: effectiveLocale,
      });

      if (hasScript) {
        const files = new Map<
          string,
          { readonly bytes: Uint8Array; readonly contentType: string }
        >();
        files.set('index.html', {
          bytes: Buffer.from(htmlDoc, 'utf8'),
          contentType: 'text/html; charset=utf-8',
        });
        files.set('script.mjs', {
          bytes: Buffer.from(scriptSource, 'utf8'),
          contentType: 'text/javascript; charset=utf-8',
        });
        previewServer = await startInMemoryPreviewServer(files);
        captureRequest = {
          target: { kind: 'url', url: previewServer.url },
          viewports: vpResolved.viewports,
          format: 'webp',
          quality: 82,
        };
      } else {
        captureRequest = {
          target: { kind: 'html', html: htmlDoc },
          viewports: vpResolved.viewports,
          format: 'webp',
          quality: 82,
        };
      }
      targetMeta = {
        target: 'prototype',
        protoId,
        status: workspace.manifest.status,
      };
    } else if (targetKind === 'page') {
      if (!(await isProjectRoot(root))) {
        return errorResult(
          redactHostPath(`目标目录不是有效的摄影站点项目（缺少 project.json）：${root}`, ctx),
        );
      }
      let loaded;
      try {
        loaded = await loadBlockSource(root, {
          toolVersion: deps.version,
          ...(deps.productionStyleFamilyRoots === undefined
            ? {}
            : { productionStyleFamilyRoots: deps.productionStyleFamilyRoots }),
          ...(deps.runtimeVendorRoots === undefined
            ? {}
            : { runtimeVendorRoots: deps.runtimeVendorRoots }),
        });
      } catch (error: unknown) {
        return errorResult(
          redactHostPath(
            `无法加载站点页面渲染上下文：${error instanceof Error ? error.message : String(error)}`,
            ctx,
          ),
        );
      }
      if (!loaded.ok) {
        return errorResult(
          redactHostPath('无法加载站点页面渲染上下文', ctx),
          redactHostPath(JSON.stringify(loaded.failure), ctx),
        );
      }

      const snapshot = loaded.snapshot;
      const project = snapshot.project;
      const pageIdArg = typeof args['pageId'] === 'string' ? args['pageId'].trim() : '';
      const targetPage: PageV2 | undefined =
        pageIdArg.length > 0
          ? snapshot.pages.find((p) => p.id === pageIdArg)
          : (snapshot.pages.find((p) => p.kind === 'home' && !p.withdrawn) ??
            snapshot.pages.find((p) => !p.withdrawn));
      if (targetPage === undefined) {
        return errorResult(
          pageIdArg.length > 0 ? `未找到页面：${pageIdArg}` : '站点中缺少可渲染的活跃页面',
        );
      }

      effectiveLocale = requestedLocale ?? project.site.sourceLocale;
      if (!project.site.locales.includes(effectiveLocale)) {
        effectiveLocale = project.site.sourceLocale;
      }

      const missingSiteLocales = LOCALES.filter((loc) => !project.site.locales.includes(loc));
      const itemGaps: LocaleGapEntry[] = [];
      const footerGaps = collectLocalizedMapGaps(project.site.footer, project.site.locales);
      if (footerGaps.length > 0) {
        itemGaps.push({ scope: 'site.footer', missingLocales: footerGaps });
      }
      const introGaps = collectLocalizedMapGaps(targetPage.intro, project.site.locales);
      if (introGaps.length > 0) {
        itemGaps.push({ scope: `page:${targetPage.id}:intro`, missingLocales: introGaps });
      }
      for (const blk of targetPage.layout.blocks) {
        for (const [bKey, bVal] of Object.entries(blk.bindings)) {
          if (bVal.type === 'text') {
            const textGaps = collectLocalizedMapGaps(bVal.value, project.site.locales);
            if (textGaps.length > 0) {
              itemGaps.push({
                scope: `block:${blk.instanceId}:binding.${bKey}`,
                missingLocales: textGaps,
              });
            }
          }
        }
      }
      localeGaps = {
        checked: true,
        expectedLocales: [...LOCALES],
        missingSiteLocales,
        itemGaps,
      };

      const renderSnapshot =
        tone === undefined
          ? snapshot
          : {
              ...snapshot,
              project: {
                ...project,
                site: {
                  ...project.site,
                  theme: buildThemeForTone(project.site.theme, tone, project.site.styleFamily?.id),
                },
              },
            };
      const primaryFamilyTokens = loaded.bundles.find((b) => b.bundle.familyTokens !== undefined)
        ?.bundle.familyTokens;
      const tokensSnap = buildThemeTokensSnapshot(
        renderSnapshot.project.site.theme,
        primaryFamilyTokens,
      );
      extraContrastAlerts = evaluateThemeContrastAlerts(tokensSnap.cssVariables);

      const resolved = resolvePageBlocks(targetPage, renderSnapshot, {
        locale: effectiveLocale,
        purpose: 'review',
        sha256Hex,
      });
      const pageView = createBlockPageView(renderSnapshot, resolved);
      const rendered = renderBlockPage({
        page: pageView,
        bundles: loaded.bundles,
        purpose: 'review',
        sha256Hex,
        runtimeVendors: loaded.runtimeVendors,
      });
      if (!rendered.ok) {
        return errorResult('页面内存渲染失败', rendered.diagnostics);
      }

      const files = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>();
      files.set('index.html', {
        bytes: Buffer.from(rendered.value.rendered.html, 'utf8'),
        contentType: 'text/html; charset=utf-8',
      });
      for (const resFile of rendered.value.resources) {
        const ext = extname(resFile.path).toLowerCase();
        files.set(resFile.path, {
          bytes: resFile.bytes,
          contentType: AUDIT_MIME_TYPES[ext] ?? 'application/octet-stream',
        });
      }

      const assetPathLookup = new Map<string, string>();
      for (const asset of snapshot.assets) {
        const sha12 = asset.sha256.slice(0, 12);
        for (const af of snapshot.assetFiles?.[asset.id] ?? []) {
          assetPathLookup.set(`assets/${sha12}-${String(af.w)}.${af.format}`, af.path);
        }
      }
      for (const imgRel of rendered.value.imagePaths) {
        const diskRel = assetPathLookup.get(imgRel);
        if (diskRel !== undefined) {
          const imgBytes = await readSafePublicAssetBytes(root, diskRel);
          if (imgBytes !== null) {
            const ext = extname(imgRel).toLowerCase();
            files.set(imgRel, {
              bytes: imgBytes,
              contentType: AUDIT_MIME_TYPES[ext] ?? 'image/webp',
            });
          }
        }
      }

      previewServer = await startInMemoryPreviewServer(files);
      captureRequest = {
        target: { kind: 'url', url: previewServer.url },
        viewports: vpResolved.viewports,
        format: 'webp',
        quality: 82,
      };
      targetMeta = {
        target: 'page',
        pageId: targetPage.id,
        pageKind: targetPage.kind,
        blockCount: targetPage.layout.blocks.length,
      };
    } else {
      // target === 'block'
      const blockId = typeof args['blockId'] === 'string' ? args['blockId'].trim() : '';
      if (blockId.length === 0) {
        return errorResult('target=block 时必须提供 blockId');
      }
      const familyIdArg =
        typeof args['familyId'] === 'string' ? args['familyId'].trim() : undefined;
      const versionArg = typeof args['version'] === 'string' ? args['version'].trim() : undefined;
      const variantIdArg =
        typeof args['variantId'] === 'string' ? args['variantId'].trim() : undefined;
      const familyRoots = resolveProductionStyleFamilyRoots(deps);

      let loadedBundle: BlockBundle | null = null;
      let loadedResource: BlockResourceView | null = null;
      const runtimeFiles: Record<string, BlockOutputFile> = {};
      let familyTokens: FamilyTokensSnapshotInput | undefined;
      let enhancement: BlockRenderBundle['enhancement'] | undefined;
      let resolvedFamilyId = familyIdArg ?? 'custom';

      // 先尝试官方风格族板块
      for (const familyRoot of familyRoots) {
        const source = createNodeResourceSource(familyRoot);
        const fam = await loadStyleFamily(source);
        if (!fam.ok || fam.value.provenance.status !== 'approved') continue;
        if (familyIdArg !== undefined && fam.value.id !== familyIdArg) continue;
        const entry = fam.value.blocks.find(
          (b) => b.id === blockId && (versionArg === undefined || b.version === versionArg),
        );
        if (entry === undefined) continue;
        const resolvedVariantId = await resolveFirstVariantId(
          () => source.readFile(`blocks/${entry.id}/${entry.version}/block.json`),
          variantIdArg,
        );
        const loadedBlock = await loadBlock(source, {
          blockId: entry.id,
          version: entry.version,
          ...(resolvedVariantId === undefined ? {} : { variantId: resolvedVariantId }),
        });
        if (!loadedBlock.ok) continue;
        loadedBundle = loadedBlock.value;
        resolvedFamilyId = fam.value.id;
        familyTokens = fam.value.tokens;
        for (const usedFont of loadedBundle.manifest.fonts) {
          const font = fam.value.fonts.find((f) => f.id === usedFont.id);
          if (font === undefined) continue;
          const bytes = await source.readFile(font.path);
          if (bytes !== null) {
            runtimeFiles[font.path] = {
              kind: 'font',
              bytes,
              sha256: font.sha256,
              path: `assets/${font.sha256}.${font.path.split('.').at(-1) ?? 'woff2'}`,
            };
          }
        }
        loadedResource = blockResourceView(loadedBundle, {
          admission: 'production-approved',
          familyDigest: fam.value.digest,
          adapterVersion: loadedBundle.manifest.provenance.adapted?.adapterVersion ?? 'native',
        });
        const scriptFile = loadedBundle.variant.files.script;
        if (loadedBundle.script !== undefined && scriptFile !== undefined) {
          enhancement = {
            source: loadedBundle.script,
            sha256: scriptFile.sha256,
            admission: 'host-reviewed',
            motion: Boolean(loadedBundle.variant.layoutBehavior?.viewportEffects),
          };
        }
        break;
      }

      // 回退尝试站点私有自定义板块 blocks/
      if (loadedBundle === null && existsSync(join(root, 'blocks'))) {
        const officialIds = await collectOfficialBlockIds(familyRoots);
        const reader = createProjectBlocksReader(root);
        let ver = versionArg;
        if (ver === undefined) {
          const versions = (await reader.listDir(blockId)) ?? [];
          ver = versions[0];
        }
        if (ver !== undefined) {
          const resolvedVariantId = await resolveFirstVariantId(
            () => reader.readFile(`${blockId}/${ver}/block.json`),
            variantIdArg,
          );
          const loadedProj = await loadProjectBlock(
            reader,
            {
              blockId,
              version: ver,
              ...(resolvedVariantId === undefined ? {} : { variantId: resolvedVariantId }),
            },
            { officialBlockIds: officialIds },
          );
          if (loadedProj.ok) {
            loadedBundle = loadedProj.value.bundle;
            loadedResource = projectBlockResourceView(loadedProj.value);
            if (loadedBundle.script !== undefined && loadedProj.value.scriptSha256 !== undefined) {
              enhancement = {
                source: loadedBundle.script,
                sha256: loadedProj.value.scriptSha256,
                admission: 'project-guarded',
                motion: Boolean(loadedBundle.variant.layoutBehavior?.viewportEffects),
              };
            }
          }
        }
      }

      if (loadedBundle === null || loadedResource === null) {
        return errorResult(`未找到目标板块：${blockId}`);
      }

      const manifest: BlockManifest = loadedBundle.manifest;
      const itemGaps: LocaleGapEntry[] = [];
      const nameGaps = collectLocalizedMapGaps(manifest.name, LOCALES);
      if (nameGaps.length > 0) {
        itemGaps.push({ scope: 'manifest.name', missingLocales: nameGaps });
      }
      if (manifest.description !== undefined) {
        const descGaps = collectLocalizedMapGaps(manifest.description, LOCALES);
        if (descGaps.length > 0) {
          itemGaps.push({ scope: 'manifest.description', missingLocales: descGaps });
        }
      }
      const variantNameGaps = collectLocalizedMapGaps(loadedBundle.variant.name, LOCALES);
      if (variantNameGaps.length > 0) {
        itemGaps.push({
          scope: `variant:${loadedBundle.variant.id}:name`,
          missingLocales: variantNameGaps,
        });
      }
      localeGaps = {
        checked: true,
        expectedLocales: [...LOCALES],
        missingSiteLocales: [],
        itemGaps,
      };

      const theme = buildThemeForTone(undefined, tone ?? 'dark', resolvedFamilyId);
      const tokensSnap = buildThemeTokensSnapshot(theme, familyTokens);
      extraContrastAlerts = evaluateThemeContrastAlerts(tokensSnap.cssVariables);

      const sampleSha = sha256Hex(TINY_SAMPLE_WEBP_BYTES);
      const sampleImgPath = `assets/${sampleSha.slice(0, 12)}-800.webp`;
      const sampleAssetId = '01JPSBAUDIT0000000000AS001';
      const sampleWorkId = '01JPSBAUDIT0000000000WK001';
      const sampleColId = '01JPSBAUDIT0000000000CT001';
      const samplePageId = '01JPSBAUDIT0000000000PG001';

      const sampleAsset: Asset = {
        id: sampleAssetId,
        sha256: sampleSha,
        bytes: TINY_SAMPLE_WEBP_BYTES.byteLength,
        mime: 'image/webp',
        width: 800,
        height: 600,
        originalPath: 'originals/sample.webp',
        importedAt: '2026-01-01T00:00:00Z',
        title: 'Sample Frame',
        text: {
          'zh-CN': '视觉自审样片',
          'zh-TW': '視覺自審樣片',
          en: 'Audit Sample',
          ja: '監査サンプル',
        },
        exif: null,
        params: [],
      };
      const sampleWork: Work = {
        id: sampleWorkId,
        kind: 'series',
        title: 'Sample Series',
        text: {
          'zh-CN': '视觉自审样片',
          'zh-TW': '視覺自審樣片',
          en: 'Audit Sample',
          ja: '監査サンプル',
        },
        customFields: [],
        createdAt: '2026-01-01T00:00:00Z',
        withdrawn: false,
        members: [sampleAssetId],
        coverAssetId: sampleAssetId,
        sceneNotes: {},
      };
      const sampleCol: Collection = {
        id: sampleColId,
        parentId: null,
        order: 0,
        name: 'Sample',
        workIds: [sampleWorkId],
        withdrawn: false,
      };
      const sampleAssetFiles: Record<string, readonly AssetArtifactFile[]> = {
        [sampleAssetId]: [
          {
            w: 800,
            format: 'webp',
            path: sampleImgPath,
            bytes: TINY_SAMPLE_WEBP_BYTES.byteLength,
            sha256: sampleSha,
          },
        ],
      };

      const bindings: Record<string, Binding> = {};
      for (const inputDef of loadedResource.inputs) {
        if (inputDef.type === 'works') {
          bindings[inputDef.name] = { type: 'works', workIds: [sampleWorkId] };
        } else if (inputDef.type === 'collection') {
          bindings[inputDef.name] = {
            type: 'collection',
            collectionId: sampleColId,
            includeDescendants: false,
            selection: 'all',
          };
        } else if (inputDef.type === 'assets') {
          bindings[inputDef.name] = { type: 'assets', assetIds: [sampleAssetId] };
        } else if (inputDef.type === 'text') {
          bindings[inputDef.name] = {
            type: 'text',
            value: {
              'zh-CN': '光影档案馆示例文本',
              'zh-TW': '光影檔案館示例文本',
              en: 'Atelier Lumina Sample Text',
              ja: '光影アーカイブサンプル',
            },
          };
        } else if (inputDef.type === 'links') {
          bindings[inputDef.name] = {
            type: 'links',
            entries: [
              {
                label: { 'zh-CN': '浏览', 'zh-TW': '瀏覽', en: 'Explore', ja: '見る' },
                role: 'primary',
                target: { type: 'page', pageId: samplePageId },
              },
            ],
          };
        } else if (inputDef.type === 'context') {
          bindings[inputDef.name] = {
            type: 'current-work',
            fields: ['title', 'text', 'members'],
          };
        }
      }

      const targetPage: PageV2 = {
        id: samplePageId,
        kind: loadedResource.pageKinds[0] ?? 'home',
        parentId: null,
        title: manifest.name[effectiveLocale] ?? manifest.name['zh-CN'] ?? blockId,
        intro: {},
        inNavigation: true,
        order: 0,
        withdrawn: false,
        layout: {
          mode: 'blocks',
          blocks: [
            loadedResource.origin === 'project'
              ? {
                  source: 'project',
                  instanceId: '01JPSBAUDIT0000000000BK001',
                  blockId: loadedResource.blockId,
                  blockVersion: loadedResource.blockVersion,
                  variantId: loadedResource.variantId,
                  params: {},
                  bindings,
                }
              : {
                  source: 'design',
                  instanceId: '01JPSBAUDIT0000000000BK001',
                  family: {
                    id: loadedResource.styleFamilyId,
                    version: loadedResource.familyVersion,
                    digest: loadedResource.familyDigest ?? '0'.repeat(64),
                  },
                  blockId: loadedResource.blockId,
                  blockVersion: loadedResource.blockVersion,
                  variantId: loadedResource.variantId,
                  params: {},
                  bindings,
                },
          ],
          chrome: { navigation: 'auto', footer: 'auto' },
          pageHeading: 'hide',
        },
      };

      const project: ProjectV2 = {
        schemaVersion: 2,
        site: {
          name: 'Visual Audit Preview',
          author: 'Light Studio',
          sourceLocale: effectiveLocale,
          locales: [...LOCALES],
          styleFamily:
            loadedResource.origin === 'project'
              ? null
              : {
                  id: loadedResource.styleFamilyId,
                  version: loadedResource.familyVersion,
                  digest: loadedResource.familyDigest ?? '0'.repeat(64),
                },
          favicon: null,
          footer: {
            'zh-CN': '© Light Studio',
            'zh-TW': '© Light Studio',
            en: '© Light Studio',
            ja: '© Light Studio',
          },
          basePath: '',
          theme,
        },
        settings: { params: { enabled: true } },
        navigation: [
          {
            pageId: samplePageId,
            label: { 'zh-CN': '首页', 'zh-TW': '首頁', en: 'Home', ja: 'ホーム' },
            order: 0,
          },
        ],
        addresses: {
          [effectiveLocale]: {
            [samplePageId]: 'index',
            [sampleWorkId]: 'works/sample',
          },
        },
      };

      const snapshot = createBlockSourceSnapshot({
        project,
        pages: [targetPage],
        works: [sampleWork],
        collections: [sampleCol],
        assets: [sampleAsset],
        resources: [loadedResource],
        assetFiles: sampleAssetFiles,
        toolVersion: deps.version,
        renderContractVersion: 4,
      });

      const resolved = resolvePageBlocks(targetPage, snapshot, {
        locale: effectiveLocale,
        currentWorkId: sampleWorkId,
        purpose: 'review',
        sha256Hex,
      });
      const pageView = createBlockPageView(snapshot, resolved);
      const requestedVendors = loadedResource.runtimeAssets;
      const runtimeVendors =
        requestedVendors !== undefined && requestedVendors.length > 0
          ? await loadRuntimeVendors(deps.runtimeVendorRoots, requestedVendors)
          : undefined;
      const rendered = renderBlockPage({
        page: pageView,
        bundles: [
          {
            bundle: loadedBundle,
            resource: loadedResource,
            files: runtimeFiles,
            ...(enhancement === undefined ? {} : { enhancement }),
          },
        ],
        purpose: 'review',
        sha256Hex,
        ...(runtimeVendors === undefined ? {} : { runtimeVendors }),
      });
      if (!rendered.ok) {
        return errorResult('板块内存渲染失败', rendered.diagnostics);
      }

      const files = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>();
      files.set('index.html', {
        bytes: Buffer.from(rendered.value.rendered.html, 'utf8'),
        contentType: 'text/html; charset=utf-8',
      });
      for (const resFile of rendered.value.resources) {
        const ext = extname(resFile.path).toLowerCase();
        files.set(resFile.path, {
          bytes: resFile.bytes,
          contentType: AUDIT_MIME_TYPES[ext] ?? 'application/octet-stream',
        });
      }
      for (const imgRel of rendered.value.imagePaths) {
        files.set(imgRel, {
          bytes: TINY_SAMPLE_WEBP_BYTES,
          contentType: 'image/webp',
        });
      }

      previewServer = await startInMemoryPreviewServer(files);
      captureRequest = {
        target: { kind: 'url', url: previewServer.url },
        viewports: vpResolved.viewports,
        format: 'webp',
        quality: 82,
      };
      targetMeta = {
        target: 'block',
        blockId: loadedResource.blockId,
        version: loadedResource.blockVersion,
        variantId: loadedResource.variantId,
        origin: loadedResource.origin,
      };
    }

    const provider = resolveVisualCaptureProvider(ctx.deps);
    const captureResult = await provider.capture(captureRequest);
    const audit = evaluateVisualAudit(captureResult, { extraContrastAlerts });

    const domContrastAlerts: VisualContrastAlert[] = [];
    for (const vp of audit.viewportSummaries) {
      for (const warn of vp.domMetrics?.contrastWarnings ?? []) {
        domContrastAlerts.push({
          source: 'dom',
          pair: warn.selector,
          ratio: warn.ratio,
          minimumRatio: warn.minimumRatio,
          foreground: warn.foreground,
          background: warn.background,
          viewport: vp.name,
          sample: warn.textSample,
        });
      }
    }
    const contrastAlerts = [...extraContrastAlerts, ...domContrastAlerts];

    const summary = {
      root: isServerMode(ctx) ? '.' : root,
      ...targetMeta,
      locale: effectiveLocale,
      tone: tone ?? 'auto',
      available: audit.available,
      backend: audit.backend,
      verdict: audit.verdict,
      score: audit.score,
      errorCount: audit.errorCount,
      warningCount: audit.warningCount,
      localeGaps,
      contrastAlerts,
      issues: audit.issues.map((issue) => ({
        ...issue,
        message: redactHostPath(issue.message, ctx),
      })),
      viewports: audit.viewportSummaries.map((vp) => ({
        name: vp.name,
        width: vp.width,
        height: vp.height,
        ok: vp.ok,
        bytes: vp.bytes,
        mimeType: vp.mimeType,
        ...(vp.domMetrics === undefined ? {} : { domMetrics: vp.domMetrics }),
        ...(vp.pixelMetrics === undefined ? {} : { pixelMetrics: vp.pixelMetrics }),
        ...(vp.error === undefined ? {} : { error: redactHostPath(vp.error, ctx) }),
      })),
      ...(audit.reason === undefined ? {} : { reason: redactHostPath(audit.reason, ctx) }),
      ...(!audit.available
        ? { installGuidance: audit.installGuidance ?? NO_CAPTURE_BACKEND_GUIDANCE }
        : {}),
    };

    const content: McpRichContentItem[] = [
      { type: 'text', text: JSON.stringify(summary, null, 2) },
    ];
    for (const vpResult of captureResult.viewports) {
      if (vpResult.ok && vpResult.base64.length > 0) {
        content.push({
          type: 'image',
          data: vpResult.base64,
          mimeType: vpResult.mimeType,
        });
      }
    }

    return richOkResult(content, summary);
  } finally {
    if (previewServer !== null) {
      await previewServer.close().catch(() => undefined);
    }
  }
}

export const BLOCKS_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_search_blocks_catalog',
      description:
        '搜索官方风格族（swiss-editorial / soft-minimal 共 597 块）与站点私有自定义板块（blocks/），返回适用页面类型、变体清单、默认参数与内容输入槽说明。推荐优先使用 psb_discover_blocks（L1）与 psb_inspect_block（L2）按意图渐进挑块。',
      annotations: {
        title: '搜索板块目录',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          query: { type: 'string', description: '按名称、说明或 id 关键词搜索。' },
          pageKind: {
            type: 'string',
            enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
            description: '按适用的页面类型过滤。',
          },
          category: { type: 'string', description: '按板块品类过滤（如 hero、gallery、about）。' },
          familyId: {
            type: 'string',
            description: '按风格族过滤（swiss-editorial / soft-minimal）。',
          },
          origin: { type: 'string', enum: ['all', 'design', 'project'] },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
      },
    },
    handler: handleSearchBlocksCatalog,
  },
  {
    definition: {
      name: 'psb_discover_blocks',
      description:
        'L1 四层渐进板块发现：按页面类型、品类、风格族、照片数量、画幅倾向、留白密度与气质筛选静态索引，仅返回最匹配的 5–8 张轻量候选卡及目录资源链接。',
      annotations: {
        title: 'L1 意图发现板块',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        properties: {
          root: { type: 'string' },
          query: { type: 'string' },
          pageKind: {
            type: 'string',
            enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
          },
          category: { type: 'string' },
          familyId: { type: 'string' },
          photoCount: { type: 'integer', minimum: 0 },
          orientation: {
            type: 'string',
            enum: ['any', 'landscape', 'portrait', 'square', 'wide'],
          },
          density: { type: 'string', enum: ['airy', 'balanced', 'dense'] },
          mood: { type: 'string' },
          origin: { type: 'string', enum: ['all', 'design', 'project'] },
          limit: { type: 'integer', minimum: 1, maximum: 8 },
        },
        additionalProperties: false,
      },
    },
    handler: handleDiscoverBlocks,
  },
  {
    definition: {
      name: 'psb_inspect_block',
      description:
        'L2 精确检查单个板块：返回完整变体列表、paramsSchema 默认值与约束、输入槽定义、contentRequirements，以及 640px 深色与浅色双底色 WebP 预览图。',
      annotations: {
        title: 'L2 检查板块契约与预览图',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        required: ['blockId'],
        properties: {
          root: { type: 'string' },
          blockId: { type: 'string' },
          familyId: { type: 'string' },
          version: { type: 'string' },
          variantId: { type: 'string' },
          origin: { type: 'string', enum: ['design', 'project'] },
        },
        additionalProperties: false,
      },
    },
    handler: handleInspectBlock,
  },
  {
    definition: {
      name: 'psb_custom_block_studio',
      description:
        '站点私有自定义板块（blocks/）Wave 1 只读工作台与静态安全审计：支持 list / read / audit，对 script.mjs 与 style.css（@import、@font-face、position: fixed、解析错误）返回精确 1-based 行号与列号。',
      annotations: {
        title: '自定义板块只读与安全审计',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: { type: 'string', enum: ['list', 'read', 'audit'] },
          blockId: { type: 'string' },
          version: { type: 'string' },
          variantId: { type: 'string' },
          css: {
            type: 'string',
            description: 'audit 模式可直接传入待检查 CSS 文本（上限 128 KiB）。',
          },
          script: {
            type: 'string',
            description: 'audit 模式可直接传入待检查 script.mjs 文本（上限 32 KiB）。',
          },
        },
        additionalProperties: false,
      },
    },
    handler: handleCustomBlockStudio,
  },
  {
    definition: {
      name: 'psb_preview_and_audit',
      description:
        '双轨纯内存视觉预览与自审（ADR-0110 §4）：支持 page / block / prototype / html 四类目标，按桌面 1200px 与手机 390px 双视口截取 WebP 截图，检查横向溢出、坏图、空白帧、空板块、控制台异常、WCAG 对比度告警与四语缺口；无可用浏览器时优雅降级提示。',
      annotations: {
        title: '视觉预览与双视口自审',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['target'],
        properties: {
          root: { type: 'string' },
          target: { type: 'string', enum: ['page', 'block', 'prototype', 'html'] },
          pageId: { type: 'string' },
          blockId: { type: 'string' },
          familyId: { type: 'string' },
          version: { type: 'string' },
          variantId: { type: 'string' },
          protoId: { type: 'string' },
          html: { type: 'string' },
          locale: { type: 'string' },
          tone: { type: 'string', enum: ['dark', 'light'] },
          viewports: {
            type: 'array',
            items: { type: 'string', enum: ['desktop', 'mobile'] },
            minItems: 1,
            maxItems: 2,
          },
        },
        additionalProperties: false,
      },
    },
    handler: handlePreviewAndAudit,
  },
];
