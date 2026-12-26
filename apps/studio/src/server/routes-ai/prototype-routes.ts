/**
 * 同源交互原型沙盒 HTTP 通道（ADR-0113 / Track 2B）：
 * - `GET  /api/ai/prototypes`
 * - `POST /api/ai/prototypes/init`
 * - `POST /api/ai/prototypes/clone-block`
 * - `GET  /api/ai/prototypes/:protoId`
 * - `POST /api/ai/prototypes/:protoId/save`
 * - `POST /api/ai/prototypes/:protoId/check`
 * - `POST /api/ai/prototypes/:protoId/auto-fix`
 * - `POST /api/ai/prototypes/:protoId/promote`
 * - `POST /api/ai/prototypes/:protoId/mount-home`
 * - `POST /api/ai/prototypes/:protoId/delete`
 * - `GET  /api/ai/prototypes/:protoId/preview`
 * - `GET  /api/ai/prototypes/:protoId/assets/:assetName`
 */

import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import type { AssetArtifactFile } from '@psb/core-schema';
import {
  deletePrototype,
  isPathWithinRoot,
  isValidPrototypeId,
  listPrototypes,
  readPageDocuments,
  readProjectDocument,
  readPrototype,
  writePrototypeFiles,
  type PrototypeTargetPageKind,
} from '@psb/project-io';
import {
  buildThemeTokensSnapshot,
  createMcpServer,
  loadAssetFiles,
  loadContentTolerant,
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  validateCustomBlockScript,
} from '@psb/skill-cli';

import { isRecord, notFound, sendEnvelope, sendTransportFailure, usageFailure } from '../http.js';
import { loadPreviewSamplePack } from '../preview-samples/index.js';
import { preconditionFailure } from '../state.js';
import type { StudioEnvelope, StudioFailure } from '../types.js';
import type { AiRouteContext } from './types.js';

function buildPreviewCsp(nonce: string): string {
  return `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' blob:; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;
}

const PHOTO_ASSET_RE = /^photo-(\d+)\.webp$/u;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function parseMcpToolJson(result: unknown): {
  readonly isError: boolean;
  readonly payload: Record<string, unknown> | null;
} {
  if (!isRecord(result) || !Array.isArray(result['content'])) {
    return { isError: true, payload: null };
  }
  const first: unknown = result['content'][0];
  const text = isRecord(first) && typeof first['text'] === 'string' ? first['text'] : '';
  let parsed: Record<string, unknown> | null = null;
  if (text !== '') {
    try {
      const raw = JSON.parse(text) as unknown;
      if (isRecord(raw)) {
        parsed = raw;
      }
    } catch {
      parsed = null;
    }
  }
  return {
    isError: result['isError'] === true,
    payload: parsed,
  };
}

function mapMcpErrorToStudioFailure(
  payload: Record<string, unknown> | null,
  fallbackPath: string,
): StudioFailure {
  const details = payload !== null && isRecord(payload['details']) ? payload['details'] : null;
  if (details !== null && typeof details['errorKind'] === 'string') {
    return { ...details, ok: false } as unknown as StudioFailure;
  }
  return preconditionFailure('invalid-state', fallbackPath);
}

async function callPrototypeMcpTool(
  ctx: AiRouteContext,
  root: string,
  toolName: string,
  args: Record<string, unknown>,
  fallbackPath: string,
): Promise<
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly failure: StudioFailure }
> {
  const server = createMcpServer({
    root,
    quiet: true,
    deps: ctx.deps.service.kernelDeps,
  });
  const rpc = await server.handleRequest({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: toolName,
      arguments: { root, ...args },
    },
  });
  if (rpc === null || !('result' in rpc)) {
    return { ok: false, failure: preconditionFailure('invalid-state', fallbackPath) };
  }
  const parsed = parseMcpToolJson(rpc.result);
  if (parsed.isError || parsed.payload === null) {
    return { ok: false, failure: mapMcpErrorToStudioFailure(parsed.payload, fallbackPath) };
  }
  return { ok: true, value: parsed.payload };
}

function decodeValidProtoId(rawSegment: string): string | null {
  let id: string;
  try {
    id = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }
  return isValidPrototypeId(id) ? id : null;
}

function parsePrototypeDataJson(raw: string | undefined): {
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
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, '')) as unknown;
    if (!isRecord(parsed)) return empty;
    const text: Record<string, string> = {};
    if (isRecord(parsed['text'])) {
      for (const [k, v] of Object.entries(parsed['text'])) {
        if (typeof v === 'string') text[k] = v;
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

function renderPrototypeFragmentHtml(options: {
  readonly protoId: string;
  readonly title: string;
  readonly fragmentHtml: string;
  readonly dataJson: string | undefined;
  readonly photoSeed: number;
}): string {
  const data = parsePrototypeDataJson(options.dataJson);
  const photoBase = `/api/ai/prototypes/${encodeURIComponent(options.protoId)}/assets`;
  const seedSuffix = `?seed=${String(options.photoSeed)}`;

  const defaultItems: readonly Record<string, unknown>[] = [1, 2, 3].map((idx) => ({
    title: `${options.title} ${String(idx)}`,
    caption: `作品示例 ${String(idx)}`,
    src: `${photoBase}/photo-${String(idx)}.webp${seedSuffix}`,
    image: `${photoBase}/photo-${String(idx)}.webp${seedSuffix}`,
    alt: `${options.title} ${String(idx)}`,
    url: '#preview',
  }));
  const resolvedItems: readonly Record<string, unknown>[] =
    data.items.length > 0
      ? data.items.map((item, idx) => ({
          ...item,
          src: `${photoBase}/photo-${String(idx + 1)}.webp${seedSuffix}`,
          image: `${photoBase}/photo-${String(idx + 1)}.webp${seedSuffix}`,
        }))
      : defaultItems;

  let rendered = options.fragmentHtml;

  // 1. 展开 {{#items}}...{{/items}}
  rendered = rendered.replace(/\{\{#items\}\}([\s\S]*?)\{\{\/items\}\}/gu, (_m, inner: string) =>
    resolvedItems
      .map((item) =>
        inner.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/gu, (_m2, key: string) => {
          const normalizedKey = key.startsWith('item.') ? key.slice('item.'.length) : key;
          if (!Object.hasOwn(item, normalizedKey)) return '';
          const val = item[normalizedKey];
          if (typeof val === 'string') return escapeHtml(val);
          return '';
        }),
      )
      .join('\n'),
  );

  // 2. 展开 {{#links.*}}...{{/links.*}} 与 {{#paragraphs.*}}...{{/paragraphs.*}}
  rendered = rendered.replace(
    /\{\{#links\.([A-Za-z0-9_-]+)\}\}([\s\S]*?)\{\{\/links\.\1\}\}/gu,
    '',
  );
  rendered = rendered.replace(
    /\{\{#paragraphs\.([A-Za-z0-9_-]+)\}\}([\s\S]*?)\{\{\/paragraphs\.\1\}\}/gu,
    (_m, key: string, inner: string) => {
      const list = data.paragraphs[key] ?? [`${options.title} 摄影叙事示例段落。`];
      return list.map((text) => inner.replace(/\{\{\.\}\}/gu, escapeHtml(text))).join('\n');
    },
  );

  // 3. 替换单值 {{text.*}} / {{link.*}} / {{title}} / {{src}}
  rendered = rendered.replace(/\{\{text\.([A-Za-z0-9_-]+)\}\}/gu, (_m, key: string) => {
    const val = data.text[key];
    return escapeHtml(val !== undefined && val !== '' ? val : options.title);
  });
  rendered = rendered.replace(/\{\{link\.([A-Za-z0-9_-]+)\}\}/gu, (_m, key: string) => {
    const val = data.link[key];
    return escapeHtml(val?.label ?? '查看更多');
  });
  rendered = rendered.replace(/\{\{paragraphs\.([A-Za-z0-9_-]+)\}\}/gu, (_m, key: string) => {
    const list = data.paragraphs[key];
    return escapeHtml(list?.[0] ?? `${options.title} 摄影叙事示例。`);
  });

  // 4. 改写图片 src（把 photo-N.webp / relative path / 空 src 映射到安全同源照片路由或内联 data URI）
  let imgCounter = 0;
  rendered = rendered.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']*)\2/giu,
    (_m, prefix: string, quote: string, srcVal: string) => {
      imgCounter += 1;
      const trimmed = srcVal.trim();
      const photoMatch = /photo-(\d+)\.(?:webp|jpe?g|png|avif)/iu.exec(trimmed);
      const photoNum = photoMatch !== null ? photoMatch[1]! : String(imgCounter);
      if (trimmed.startsWith(`${photoBase}/photo-`)) {
        return `${prefix}${quote}${escapeHtml(trimmed)}${quote}`;
      }
      return `${prefix}${quote}${photoBase}/photo-${photoNum}.webp${seedSuffix}${quote}`;
    },
  );

  // 5. 若片段内部含 {{...}} 残余，兜底清空，避免原样泄露花括号；再过 parse5 白名单清洗
  rendered = rendered.replace(/\{\{[^{}]+\}\}/gu, escapeHtml(options.title));

  return sanitizePrototypeFragmentHtml(rendered);
}

async function inlinePreviewPhotoDataUris(
  html: string,
  root: string | null,
  protoId: string,
  fallbackSeed: number,
): Promise<string> {
  const photoBase = `/api/ai/prototypes/${encodeURIComponent(protoId)}/assets/photo-`;
  const escapedBase = photoBase.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = new RegExp(`${escapedBase}(\\d+)\\.webp(?:\\?seed=(\\d+))?`, 'gu');
  const matches = [...html.matchAll(pattern)];
  if (matches.length === 0) {
    return html;
  }
  const cache = new Map<string, string>();
  for (const match of matches) {
    const key = match[0];
    if (cache.has(key)) continue;
    const idx = Number.parseInt(match[1] ?? '1', 10);
    const seed = match[2] !== undefined ? Number.parseInt(match[2], 10) : Math.max(0, fallbackSeed);
    const resolved = await resolvePublicPreviewPhoto(root, idx, Number.isFinite(seed) ? seed : 0);
    cache.set(key, `data:${resolved.mime};base64,${resolved.bytes.toString('base64')}`);
  }
  return html.replace(pattern, (full) => cache.get(full) ?? full);
}

const TONE_OVERRIDES: Record<'dark' | 'light', Readonly<Record<string, string>>> = {
  dark: {
    '--psb-bg': '#0f1218',
    '--psb-bg-alt': '#171c25',
    '--psb-ink': '#f4f2ec',
    '--psb-muted': '#a6a095',
    '--psb-line': 'rgba(244, 242, 236, 0.14)',
    '--psb-accent': '#d9b97a',
    '--psb-accent-ink': '#161411',
  },
  light: {
    '--psb-bg': '#faf8f4',
    '--psb-bg-alt': '#f1ece3',
    '--psb-ink': '#1a1917',
    '--psb-muted': '#676157',
    '--psb-line': 'rgba(26, 25, 23, 0.14)',
    '--psb-accent': '#8b5e2b',
    '--psb-accent-ink': '#faf8f4',
  },
};

const MIME_BY_FORMAT: Readonly<Record<AssetArtifactFile['format'], string>> = {
  webp: 'image/webp',
  avif: 'image/avif',
  jpeg: 'image/jpeg',
};

async function resolvePublicPreviewPhoto(
  root: string | null,
  photoIndex: number,
  seed: number,
): Promise<{ readonly bytes: Buffer; readonly mime: string }> {
  if (root !== null) {
    const projectReal = await realpath(root).catch(() => null);
    const publicRoot =
      projectReal !== null
        ? await realpath(join(projectReal, 'assets', 'public')).catch(() => null)
        : null;
    if (projectReal !== null && publicRoot !== null) {
      const content = await loadContentTolerant(root, { skipPages: true }).catch(() => null);
      if (content !== null && content.value.assets.length > 0) {
        const assetFiles = await loadAssetFiles(root, content.value.assets).catch(
          (): Readonly<Record<string, AssetArtifactFile[]>> => ({}),
        );
        const candidates: Array<{ readonly absPath: string; readonly mime: string }> = [];
        for (const asset of content.value.assets) {
          const variants = [...(assetFiles[asset.id] ?? [])].sort((a, b) => a.w - b.w);
          const preferred =
            variants.find((v) => v.w >= 960 && v.format === 'webp') ??
            variants.find((v) => v.w >= 960) ??
            variants[variants.length - 1];
          if (preferred === undefined) continue;
          // 严禁接触 assets/originals/，仅允许 assets/public/<sha>/ 下的派生公开图
          if (!preferred.path.startsWith('assets/public/')) {
            continue;
          }
          const abs = await realpath(join(projectReal, preferred.path)).catch(() => null);
          if (abs !== null && isPathWithinRoot(publicRoot, abs)) {
            candidates.push({
              absPath: abs,
              mime: MIME_BY_FORMAT[preferred.format] ?? 'image/webp',
            });
          }
        }
        if (candidates.length > 0) {
          const picked =
            candidates[(Math.max(0, photoIndex - 1) + Math.max(0, seed)) % candidates.length]!;
          const bytes = await readFile(picked.absPath).catch(() => null);
          if (bytes !== null) {
            return { bytes, mime: picked.mime };
          }
        }
      }
    }
  }

  const pack = loadPreviewSamplePack();
  const sampleList = pack.media;
  const pickedSample =
    sampleList[(Math.max(0, photoIndex - 1) + Math.max(0, seed)) % sampleList.length]!;
  return {
    bytes: Buffer.from(pickedSample.bytes),
    mime: pickedSample.mime,
  };
}

function buildRunnerScript(protoId: string): string {
  const safeId = JSON.stringify(protoId);
  return `const root = document.getElementById('psb-proto-root');
if (root) {
  const reducedMotion = root.dataset.motion === 'reduced';
  let inputs = {};
  let params = {};
  try {
    inputs = JSON.parse(root.dataset.inputs || '{}');
  } catch {
    inputs = {};
  }
  try {
    params = JSON.parse(root.dataset.params || '{}');
  } catch {
    params = {};
  }
  const controller = new AbortController();
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  try {
    const mod = await import('/api/ai/prototypes/' + encodeURIComponent(${safeId}) + '/assets/script.mjs');
    if (typeof mod.init === 'function') {
      await mod.init({ root, inputs, params, signal: controller.signal, reducedMotion });
    }
  } catch {
    // 静态退化兜底：脚本异常时保留完整 HTML 排版
  }
}
`;
}

export async function handlePrototypeRoutes(ctx: AiRouteContext): Promise<boolean> {
  // 1. GET /api/ai/prototypes
  if (ctx.pathname === '/api/ai/prototypes') {
    await ctx.respondRead(async () => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      const prototypes = await listPrototypes(root);
      sendEnvelope(ctx.res, {
        ok: true,
        value: { prototypes },
      });
    });
    return true;
  }

  // 2. POST /api/ai/prototypes/init
  if (ctx.pathname === '/api/ai/prototypes/init') {
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(ctx.res, usageFailure('body', 'JSON object', ctx.describeType(body)));
        return;
      }
      const id = typeof body['id'] === 'string' ? body['id'].trim() : '';
      if (!isValidPrototypeId(id)) {
        const receivedId = typeof body['id'] === 'string' ? body['id'] : '';
        sendEnvelope(ctx.res, usageFailure('id', 'kebab-case prototype id', receivedId));
        return;
      }
      const toolArgs: Record<string, unknown> = { id };
      if (typeof body['title'] === 'string') toolArgs['title'] = body['title'];
      if (Array.isArray(body['targetPageKinds'])) {
        toolArgs['targetPageKinds'] = body['targetPageKinds'];
      }
      if (typeof body['html'] === 'string') toolArgs['html'] = body['html'];
      if (typeof body['css'] === 'string') toolArgs['css'] = body['css'];
      if (typeof body['script'] === 'string') toolArgs['script'] = body['script'];
      if (typeof body['dataJson'] === 'string') toolArgs['dataJson'] = body['dataJson'];

      const outcome = await callPrototypeMcpTool(
        ctx,
        root,
        'psb_prototype_init',
        toolArgs,
        `.studio/ai-prototypes/${id}`,
      );
      if (!outcome.ok) {
        sendEnvelope(ctx.res, outcome.failure);
        return;
      }
      ctx.deps.hub.broadcast({ type: 'file.changed', path: `.studio/ai-prototypes/${id}` });
      await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
      sendEnvelope(ctx.res, { ok: true, value: outcome.value });
    });
    return true;
  }

  // 3. POST /api/ai/prototypes/clone-block
  if (ctx.pathname === '/api/ai/prototypes/clone-block') {
    await ctx.respondWrite(async (body) => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(ctx.res, usageFailure('body', 'JSON object', ctx.describeType(body)));
        return;
      }
      const fromBlockId = typeof body['fromBlockId'] === 'string' ? body['fromBlockId'].trim() : '';
      const newProtoId = typeof body['newProtoId'] === 'string' ? body['newProtoId'].trim() : '';
      if (fromBlockId === '' || !isValidPrototypeId(newProtoId)) {
        sendEnvelope(
          ctx.res,
          usageFailure('newProtoId', 'fromBlockId and valid newProtoId', newProtoId),
        );
        return;
      }
      const toolArgs: Record<string, unknown> = { fromBlockId, newProtoId };
      if (typeof body['familyId'] === 'string') toolArgs['familyId'] = body['familyId'];
      if (typeof body['version'] === 'string') toolArgs['version'] = body['version'];
      if (typeof body['title'] === 'string') toolArgs['title'] = body['title'];

      const outcome = await callPrototypeMcpTool(
        ctx,
        root,
        'psb_prototype_clone_block',
        toolArgs,
        `.studio/ai-prototypes/${newProtoId}`,
      );
      if (!outcome.ok) {
        sendEnvelope(ctx.res, outcome.failure);
        return;
      }
      ctx.deps.hub.broadcast({
        type: 'file.changed',
        path: `.studio/ai-prototypes/${newProtoId}`,
      });
      await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
      sendEnvelope(ctx.res, { ok: true, value: outcome.value });
    });
    return true;
  }

  // 4. GET /api/ai/prototypes/:protoId/preview
  const previewMatch = /^\/api\/ai\/prototypes\/([^/]+)\/preview$/u.exec(ctx.pathname);
  if (previewMatch !== null) {
    await ctx.respondRead(async () => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const protoId = decodeValidProtoId(previewMatch[1] ?? '');
      if (protoId === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      let workspace;
      try {
        workspace = await readPrototype(root, protoId);
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (workspace === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }

      const toneParam = ctx.url.searchParams.get('tone');
      const tone: 'dark' | 'light' = toneParam === 'light' ? 'light' : 'dark';
      const motionParam = ctx.url.searchParams.get('motion');
      const motion: 'normal' | 'reduced' = motionParam === 'reduced' ? 'reduced' : 'normal';
      const rawSeed = Number.parseInt(ctx.url.searchParams.get('photoSeed') ?? '0', 10);
      const photoSeed = Number.isFinite(rawSeed) && rawSeed >= 0 ? rawSeed : 0;

      const projectDoc = await readProjectDocument(root).catch(() => null);
      const theme =
        projectDoc !== null && projectDoc.ok && projectDoc.value.kind === 'v2'
          ? projectDoc.value.value.site.theme
          : undefined;
      const themeSnap = buildThemeTokensSnapshot(theme);
      const mergedVars: Record<string, string> = {
        ...themeSnap.cssVariables,
        ...TONE_OVERRIDES[tone],
      };
      const varsCss = Object.entries(mergedVars)
        .map(([k, v]) => `${k}: ${v};`)
        .join(' ');

      const rawRenderedFragment = renderPrototypeFragmentHtml({
        protoId,
        title: workspace.manifest.title,
        fragmentHtml: workspace.files['fragment.html'] ?? '',
        dataJson: workspace.files['data.json'],
        photoSeed,
      });
      const renderedFragment = await inlinePreviewPhotoDataUris(
        rawRenderedFragment,
        root,
        protoId,
        photoSeed,
      );

      const parsedData = parsePrototypeDataJson(workspace.files['data.json']);
      const scriptText = workspace.files['script.mjs'];
      const hasValidScript =
        scriptText !== undefined &&
        scriptText.trim() !== '' &&
        validateCustomBlockScript(scriptText).ok;
      const safeCss = sanitizePrototypeCss(workspace.files['style.css'] ?? '');
      const nonce = randomBytes(16).toString('hex');

      const runnerTag = hasValidScript
        ? `<script type="module" nonce="${nonce}">
const root = document.getElementById('psb-proto-root');
if (root) {
  const reducedMotion = root.dataset.motion === 'reduced';
  let inputs = {};
  let params = {};
  try { inputs = JSON.parse(root.dataset.inputs || '{}'); } catch { inputs = {}; }
  try { params = JSON.parse(root.dataset.params || '{}'); } catch { params = {}; }
  const controller = new AbortController();
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  const blobUrl = URL.createObjectURL(new Blob([${JSON.stringify(scriptText).replaceAll('</', '<\\/')}], { type: 'text/javascript' }));
  try {
    const mod = await import(blobUrl);
    if (typeof mod.init === 'function') {
      await mod.init({ root, inputs, params, signal: controller.signal, reducedMotion });
    }
  } catch {
    // 静态退化兜底：脚本异常时保留完整 HTML 排版
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
</script>`
        : '';

      const html = `<!doctype html>
<html lang="zh-CN" data-tone="${tone}" data-motion="${motion}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(workspace.manifest.title)}</title>
<style>
  :root { ${varsCss} }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--psb-bg, #0f1218); color: var(--psb-ink, #f4f2ec); font-family: var(--psb-font-body, system-ui, sans-serif); min-height: 100%; }
  #psb-proto-root { padding: 24px; min-height: 100vh; }
  ${motion === 'reduced' ? '*, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; scroll-behavior: auto !important; }' : ''}
  ${safeCss}
</style>
</head>
<body>
  <main id="psb-proto-root" class="psb-block-scope" data-proto-id="${escapeHtml(protoId)}" data-tone="${tone}" data-motion="${motion}" data-photo-seed="${String(photoSeed)}" data-inputs="${escapeHtml(JSON.stringify(parsedData.text))}" data-params="${escapeHtml(JSON.stringify(parsedData.params))}">
    ${renderedFragment}
  </main>
  ${runnerTag}
</body>
</html>`;

      const bytes = Buffer.from(html, 'utf8');
      ctx.res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'content-security-policy': buildPreviewCsp(nonce),
        'x-content-type-options': 'nosniff',
      });
      ctx.res.end(bytes);
    });
    return true;
  }

  // 5. GET /api/ai/prototypes/:protoId/assets/:assetName
  const assetMatch = /^\/api\/ai\/prototypes\/([^/]+)\/assets\/([^/]+)$/u.exec(ctx.pathname);
  if (assetMatch !== null) {
    await ctx.respondRead(async () => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const protoId = decodeValidProtoId(assetMatch[1] ?? '');
      let assetName: string;
      try {
        assetName = decodeURIComponent(assetMatch[2] ?? '');
      } catch {
        assetName = '';
      }
      if (protoId === null || assetName === '') {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }

      if (assetName === 'runner.mjs') {
        const bytes = Buffer.from(buildRunnerScript(protoId), 'utf8');
        ctx.res.writeHead(200, {
          'content-type': 'application/javascript; charset=utf-8',
          'content-length': bytes.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        ctx.res.end(bytes);
        return;
      }

      let workspace;
      try {
        workspace = await readPrototype(root, protoId);
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (workspace === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }

      if (assetName === 'style.css') {
        const css = workspace.files['style.css'] ?? '';
        const bytes = Buffer.from(css, 'utf8');
        ctx.res.writeHead(200, {
          'content-type': 'text/css; charset=utf-8',
          'content-length': bytes.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        ctx.res.end(bytes);
        return;
      }

      if (assetName === 'script.mjs') {
        const script = workspace.files['script.mjs'];
        if (script === undefined || !validateCustomBlockScript(script).ok) {
          sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
          return;
        }
        const bytes = Buffer.from(script, 'utf8');
        ctx.res.writeHead(200, {
          'content-type': 'application/javascript; charset=utf-8',
          'content-length': bytes.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        ctx.res.end(bytes);
        return;
      }

      const photoMatch = PHOTO_ASSET_RE.exec(assetName);
      if (photoMatch !== null) {
        const idx = Number.parseInt(photoMatch[1] ?? '1', 10);
        const rawSeed = Number.parseInt(ctx.url.searchParams.get('seed') ?? '0', 10);
        const seed = Number.isFinite(rawSeed) && rawSeed >= 0 ? rawSeed : 0;
        const resolved = await resolvePublicPreviewPhoto(root, idx, seed);
        ctx.res.writeHead(200, {
          'content-type': resolved.mime,
          'content-length': resolved.bytes.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        ctx.res.end(resolved.bytes);
        return;
      }

      sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
    });
    return true;
  }

  // 6. POST /api/ai/prototypes/:protoId/(save|check|auto-fix|promote|mount-home|delete)
  const actionMatch =
    /^\/api\/ai\/prototypes\/([^/]+)\/(save|check|auto-fix|promote|mount-home|delete)$/u.exec(
      ctx.pathname,
    );
  if (actionMatch !== null) {
    await ctx.respondWrite(async (body) => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const protoId = decodeValidProtoId(actionMatch[1] ?? '');
      if (protoId === null) {
        sendEnvelope(ctx.res, usageFailure('id', 'kebab-case prototype id', actionMatch[1] ?? ''));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }

      const action = actionMatch[2]!;
      const bodyRec = isRecord(body) ? body : {};

      if (action === 'save') {
        let existing;
        try {
          existing = await readPrototype(root, protoId);
        } catch {
          sendEnvelope(
            ctx.res,
            preconditionFailure('invalid-state', `.studio/ai-prototypes/${protoId}`),
          );
          return;
        }
        if (existing === null) {
          const notFoundFailure: StudioFailure = {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'not-found', path: `.studio/ai-prototypes/${protoId}` },
          };
          sendEnvelope(ctx.res, notFoundFailure);
          return;
        }
        const nextTitle =
          typeof bodyRec['title'] === 'string' && bodyRec['title'].trim() !== ''
            ? bodyRec['title'].trim()
            : existing.manifest.title;
        const nextKinds = Array.isArray(bodyRec['targetPageKinds'])
          ? bodyRec['targetPageKinds'].filter(
              (k): k is PrototypeTargetPageKind =>
                typeof k === 'string' &&
                ['home', 'gallery', 'about', 'detail-preset', 'custom'].includes(k),
            )
          : existing.manifest.targetPageKinds;
        let saved;
        try {
          saved = await writePrototypeFiles(root, protoId, {
            manifest: {
              ...existing.manifest,
              title: nextTitle,
              targetPageKinds: nextKinds.length > 0 ? nextKinds : existing.manifest.targetPageKinds,
              updatedAt: ctx.deps.service.importDeps.now().toISOString(),
            },
            files: {
              ...(typeof bodyRec['html'] === 'string' ? { 'fragment.html': bodyRec['html'] } : {}),
              ...(typeof bodyRec['css'] === 'string' ? { 'style.css': bodyRec['css'] } : {}),
              ...(typeof bodyRec['script'] === 'string' ? { 'script.mjs': bodyRec['script'] } : {}),
              ...(typeof bodyRec['dataJson'] === 'string'
                ? { 'data.json': bodyRec['dataJson'] }
                : {}),
            },
          });
        } catch {
          sendEnvelope(
            ctx.res,
            preconditionFailure('invalid-state', `.studio/ai-prototypes/${protoId}`),
          );
          return;
        }
        ctx.deps.hub.broadcast({ type: 'file.changed', path: `.studio/ai-prototypes/${protoId}` });
        await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
        sendEnvelope(ctx.res, {
          ok: true,
          value: { prototype: saved },
        });
        return;
      }

      if (action === 'check' || action === 'auto-fix') {
        const outcome = await callPrototypeMcpTool(
          ctx,
          root,
          'psb_prototype_check',
          {
            id: protoId,
            autoFix: action === 'auto-fix',
            visual: bodyRec['visual'] === true,
          },
          `.studio/ai-prototypes/${protoId}`,
        );
        if (!outcome.ok) {
          sendEnvelope(ctx.res, outcome.failure);
          return;
        }
        if (action === 'auto-fix') {
          ctx.deps.hub.broadcast({
            type: 'file.changed',
            path: `.studio/ai-prototypes/${protoId}`,
          });
          await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
        }
        sendEnvelope(ctx.res, { ok: true, value: outcome.value });
        return;
      }

      if (action === 'promote' || action === 'mount-home') {
        let resolvedAddToPageId =
          typeof bodyRec['addToPageId'] === 'string' ? bodyRec['addToPageId'] : undefined;
        if (action === 'mount-home') {
          const allPages = await readPageDocuments(root).catch(() => []);
          const homeDoc = allPages.find((doc) => doc.kind === 'v2' && doc.value.kind === 'home');
          resolvedAddToPageId = homeDoc !== undefined ? homeDoc.value.id : 'home';
        }
        const toolArgs: Record<string, unknown> = {
          id: protoId,
          ...(typeof bodyRec['blockId'] === 'string' ? { blockId: bodyRec['blockId'] } : {}),
          ...(typeof bodyRec['version'] === 'string' ? { version: bodyRec['version'] } : {}),
          ...(resolvedAddToPageId === undefined ? {} : { addToPageId: resolvedAddToPageId }),
          ...(bodyRec['dryRun'] === true ? { dryRun: true } : {}),
        };

        const outcome = await callPrototypeMcpTool(
          ctx,
          root,
          'psb_prototype_promote',
          toolArgs,
          `.studio/ai-prototypes/${protoId}`,
        );
        if (!outcome.ok) {
          sendEnvelope(ctx.res, outcome.failure);
          return;
        }

        if (outcome.value['mode'] === 'staged' && typeof outcome.value['proposalId'] === 'string') {
          const resolvedBlockId =
            typeof outcome.value['blockId'] === 'string' ? outcome.value['blockId'] : protoId;
          ctx.deps.hub.broadcast({
            type: 'proposal.created',
            proposalId: outcome.value['proposalId'],
            title: `转正组件 ${resolvedBlockId}`,
            itemCount: 1,
          });
          await ctx.deps.collabSync?.refreshBaseline(['prototypes', 'proposals']);
        } else if (outcome.value['mode'] === 'promoted') {
          const resolvedTargetDir =
            typeof outcome.value['targetDir'] === 'string'
              ? outcome.value['targetDir']
              : `blocks/${protoId}`;
          ctx.deps.service.bumpRevision();
          ctx.deps.hub.broadcast({
            type: 'file.changed',
            path: resolvedTargetDir,
          });
          await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
        }

        const envelope: StudioEnvelope = { ok: true, value: outcome.value };
        sendEnvelope(ctx.res, envelope);
        return;
      }

      if (action === 'delete') {
        let deleted: boolean;
        try {
          deleted = await deletePrototype(root, protoId);
        } catch {
          sendEnvelope(
            ctx.res,
            preconditionFailure('invalid-state', `.studio/ai-prototypes/${protoId}`),
          );
          return;
        }
        ctx.deps.hub.broadcast({ type: 'file.changed', path: `.studio/ai-prototypes/${protoId}` });
        await ctx.deps.collabSync?.refreshBaseline(['prototypes']);
        sendEnvelope(ctx.res, {
          ok: true,
          value: { deleted, protoId },
        });
        return;
      }
    });
    return true;
  }

  // 7. GET /api/ai/prototypes/:protoId
  const detailMatch = /^\/api\/ai\/prototypes\/([^/]+)$/u.exec(ctx.pathname);
  if (detailMatch !== null) {
    await ctx.respondRead(async () => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const protoId = decodeValidProtoId(detailMatch[1] ?? '');
      if (protoId === null) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      let loaded;
      try {
        loaded = await readPrototype(root, protoId);
      } catch {
        sendEnvelope(
          ctx.res,
          preconditionFailure('invalid-state', `.studio/ai-prototypes/${protoId}`),
        );
        return;
      }
      if (loaded === null) {
        const notFoundFailure: StudioFailure = {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'not-found', path: `.studio/ai-prototypes/${protoId}` },
        };
        sendEnvelope(ctx.res, notFoundFailure);
        return;
      }
      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          prototype: loaded,
          manifest: loaded.manifest,
          files: loaded.files,
        },
      });
    });
    return true;
  }

  return false;
}
