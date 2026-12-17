#!/usr/bin/env node
/**
 * 批量双底色（深色 darkroom / 浅色 paper）板块缩略图截取脚本（B1-3 / ADR-0099）。
 *
 * 用法：
 *   node scripts/capture-block-thumbs.mjs --family <swiss-editorial|soft-minimal|all> [--blocks id1,id2] [--variants id1,id2] [--concurrency 4] [--skip-existing] [--no-refresh-digests]
 *
 * 特点：
 * - 复用 `apps/studio/src/server/preview-samples` 本地样片与 `renderBlockPage`（零外网请求）；
 * - 复用 `packages/skill-cli` 导出的 `loadRuntimeVendors` 按需加载离线运行时（如 three.js）；
 * - 单实例 Playwright Chromium + 并发页面池在 `1280×800` 视口下按板块自然高度截取深浅双图（钳位 `120–2200px`），经 `sharp` 等比压为宽 `640px` 的 WebP；
 * - 仅当 `block.json` 的 `preview.{thumbnail,thumbnailDark,thumbnailLight,sourceViewport}` 发生变化时才回写清单并刷新校验码。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium } from '@playwright/test';

import { computeManifestDigest, refreshBlockDigests } from './refresh-block-digests.mjs';

const SUPPORTED_FAMILIES = /** @type {const} */ (['swiss-editorial', 'soft-minimal']);
const VIEWPORT = { width: 1280, height: 800 };
const THUMB_WIDTH = 640;
const MIN_CAPTURE_HEIGHT = 120;
const MAX_CAPTURE_HEIGHT = 2200;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * 解析命令行参数。
 * @param {readonly string[]} argv
 */
export function parseArgs(argv) {
  /** @type {'all' | 'swiss-editorial' | 'soft-minimal'} */
  let family = 'all';
  /** @type {string[] | undefined} */
  let blocks;
  /** @type {string[] | undefined} */
  let variants;
  let concurrency = 4;
  let skipExisting = false;
  let refreshDigests = true;
  /** @type {string | undefined} */
  let targetRoot;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--skip-existing') {
      skipExisting = true;
      continue;
    }
    if (token === '--no-refresh-digests') {
      refreshDigests = false;
      continue;
    }
    if (token === '--family' || token.startsWith('--family=')) {
      const value = token.startsWith('--family=') ? token.slice('--family='.length) : argv[++index];
      if (!value || (value !== 'all' && !SUPPORTED_FAMILIES.includes(/** @type {any} */ (value)))) {
        throw new Error(
          `Unsupported --family "${String(value)}" (expected swiss-editorial | soft-minimal | all)`,
        );
      }
      family = /** @type {'all' | 'swiss-editorial' | 'soft-minimal'} */ (value);
      continue;
    }
    if (token === '--blocks' || token.startsWith('--blocks=')) {
      const value = token.startsWith('--blocks=') ? token.slice('--blocks='.length) : argv[++index];
      if (!value) {
        throw new Error('Missing value for --blocks');
      }
      blocks = value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      if (blocks.length === 0) {
        throw new Error('--blocks must include at least one block id');
      }
      continue;
    }
    if (token === '--concurrency' || token.startsWith('--concurrency=')) {
      const raw = token.startsWith('--concurrency=')
        ? token.slice('--concurrency='.length)
        : argv[++index];
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 16) {
        throw new Error(`Invalid --concurrency "${String(raw)}" (expected integer 1..16)`);
      }
      concurrency = parsed;
      continue;
    }
    if (token === '--variants' || token.startsWith('--variants=')) {
      const value = token.startsWith('--variants=')
        ? token.slice('--variants='.length)
        : argv[++index];
      if (!value || value.startsWith('--')) {
        throw new Error('Missing value for --variants');
      }
      variants = value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      if (variants.length === 0) {
        throw new Error('--variants must include at least one variant id');
      }
      continue;
    }
    if (token === '--target-root') {
      const value = argv[++index];
      if (!value) {
        throw new Error('Missing value for --target-root');
      }
      targetRoot = resolve(value);
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  return {
    family,
    blocks,
    ...(variants === undefined ? {} : { variants }),
    concurrency,
    skipExisting,
    refreshDigests,
    ...(targetRoot === undefined ? {} : { targetRoot }),
  };
}

function resolveChromiumExecutable() {
  for (const key of ['PW_CHROMIUM_EXECUTABLE', 'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH']) {
    const candidate = process.env[key]?.trim();
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function formatJson(value) {
  const raw = JSON.stringify(value, null, 2) + '\n';
  try {
    const prettier = await import('prettier');
    return await prettier.format(raw, {
      parser: 'json',
      printWidth: 100,
      endOfLine: 'lf',
    });
  } catch {
    return raw;
  }
}

/**
 * 在内存中启动零写盘静态预览服务，供 Playwright 同源加载每个板块的 HTML/CSS/MJS/WebP/Vendor。
 */
async function startMemoryPreviewServer() {
  /** @type {Map<string, Map<string, { bytes: Uint8Array; contentType: string }>>} */
  const jobs = new Map();

  const server = createHttpServer((req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
    const match = /^\/job\/([^/]+)\/(.+)$/u.exec(urlPath);
    if (!match) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const jobFiles = jobs.get(match[1]);
    const asset = jobFiles?.get(match[2]);
    if (!asset) {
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

  const port = await new Promise((resolvePort, rejectPort) => {
    server.once('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolvePort(typeof addr === 'object' && addr !== null ? addr.port : 0);
    });
  });

  const baseUrl = `http://127.0.0.1:${String(port)}`;
  return {
    baseUrl,
    registerJob(jobId, files) {
      jobs.set(jobId, files);
    },
    unregisterJob(jobId) {
      jobs.delete(jobId);
    },
    async close() {
      await new Promise((resolveClose) => server.close(() => resolveClose(undefined)));
    },
  };
}

function contentTypeOf(relPath) {
  const ext = extname(relPath).toLowerCase();
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}

/**
 * 用 `renderBlockPage` 在内存中生成指定深浅底色的板块 HTML 与配套子资源表。
 */
function buildTonePreviewFiles({ kernel, bundle, resource, runtimeFiles, runtimeVendors, tone }) {
  const assembled = kernel.assembleBlockPreviewSample(resource, {
    locale: 'zh-CN',
    tone,
  });
  const snapshot = kernel.createBlockSourceSnapshot(assembled.snapshot);
  const resolved = kernel.resolvePageBlocks(assembled.page, snapshot, {
    locale: assembled.locale,
    ...(assembled.currentWorkId === undefined ? {} : { currentWorkId: assembled.currentWorkId }),
    purpose: 'review',
    sha256Hex: kernel.sha256Hex,
  });

  const pageView = kernel.createBlockPageView(snapshot, resolved);
  const scriptFile = bundle.variant.files.script;
  const enhancement =
    bundle.script !== undefined && scriptFile !== undefined
      ? {
          source: bundle.script,
          sha256: scriptFile.sha256,
          admission: 'host-reviewed',
          motion: Boolean(bundle.variant.layoutBehavior?.viewportEffects),
        }
      : undefined;

  const renderBundle = {
    bundle,
    resource,
    files: runtimeFiles,
    ...(enhancement === undefined ? {} : { enhancement }),
  };

  const rendered = kernel.renderBlockPage({
    page: pageView,
    bundles: [renderBundle],
    purpose: 'review',
    sha256Hex: kernel.sha256Hex,
    ...(runtimeVendors === undefined ? {} : { runtimeVendors }),
  });

  if (!rendered.ok) {
    throw new Error(
      `renderBlockPage failed for ${resource.blockId} (${tone}): ${JSON.stringify(rendered.diagnostics)}`,
    );
  }

  /** @type {Map<string, { bytes: Uint8Array; contentType: string }>} */
  const files = new Map();
  files.set('index.html', {
    bytes: new TextEncoder().encode(rendered.value.rendered.html),
    contentType: 'text/html; charset=utf-8',
  });
  for (const resFile of rendered.value.resources) {
    files.set(resFile.path, {
      bytes: resFile.bytes,
      contentType: contentTypeOf(resFile.path),
    });
  }
  for (const imagePath of rendered.value.imagePaths) {
    const sampleFile = assembled.mediaFiles.get(imagePath);
    if (sampleFile) {
      files.set(imagePath, {
        bytes: sampleFile.bytes,
        contentType: sampleFile.mime,
      });
    }
  }
  return files;
}

/**
 * 在 `1280×800` 视口下按板块自然高度（钳位 120..2200px）截取整块画面，经 `sharp` 等比压为宽 `640px` WebP。
 */
async function captureToneWebp({ page, sharp, server, jobId, files }) {
  server.registerJob(jobId, files);
  try {
    await page.goto(`${server.baseUrl}/job/${jobId}/index.html`, {
      waitUntil: 'networkidle',
      timeout: 20_000,
    });

    const captureHeight = await page.evaluate(
      async ({ minHeight, maxHeight }) => {
        // 移除通用外框页眉/页脚，确保缩略图只展示板块自身视觉结构
        for (const selector of ['.psb-neutral-header', '.psb-neutral-footer', '.psb-skip']) {
          document.querySelector(selector)?.remove();
        }
        if (document.fonts && typeof document.fonts.ready?.then === 'function') {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolveTimer) => setTimeout(resolveTimer, 1500)),
          ]);
        }
        const images = [...document.querySelectorAll('img')];
        await Promise.race([
          Promise.all(
            images.map((img) => {
              if (img.complete) {
                return typeof img.decode === 'function' ? img.decode().catch(() => {}) : undefined;
              }
              return new Promise((resolveImg) => {
                img.addEventListener('load', () => resolveImg(undefined), { once: true });
                img.addEventListener('error', () => resolveImg(undefined), { once: true });
              });
            }),
          ),
          new Promise((resolveTimer) => setTimeout(resolveTimer, 3000)),
        ]);

        await new Promise((resolveFrame) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame(undefined))),
        );
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 120));

        const section = document.querySelector('section[data-block-instance]');
        const main = document.getElementById('psb-main');
        const rawHeight = section
          ? Math.ceil(Math.max(section.getBoundingClientRect().height, section.scrollHeight))
          : main
            ? Math.ceil(Math.max(main.getBoundingClientRect().height, main.scrollHeight))
            : Math.ceil(document.documentElement.scrollHeight);
        const effectiveHeight = rawHeight > 0 ? rawHeight : 800;
        return Math.min(maxHeight, Math.max(minHeight, effectiveHeight));
      },
      { minHeight: MIN_CAPTURE_HEIGHT, maxHeight: MAX_CAPTURE_HEIGHT },
    );

    const pngBuffer = await page.screenshot({
      type: 'png',
      fullPage: true,
      clip: { x: 0, y: 0, width: VIEWPORT.width, height: captureHeight },
    });

    const webpBuffer = await sharp(pngBuffer)
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82, effort: 5 })
      .toBuffer();

    return new Uint8Array(webpBuffer);
  } finally {
    server.unregisterJob(jobId);
  }
}

/**
 * 加载工作区 TS 内核与本地样片装配器（零构建步骤，经 Vite SSR `@psb/source` 条件）。
 */
async function loadKernelModules(repoRoot) {
  const resolveFromStudio = createRequire(join(repoRoot, 'apps', 'studio', 'package.json'));
  const { createServer: createViteServer } = await import(
    pathToFileURL(resolveFromStudio.resolve('vite')).href
  );

  const vite = await createViteServer({
    root: repoRoot,
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    resolve: { conditions: ['@psb/source', 'node', 'import'] },
    ssr: { resolve: { conditions: ['@psb/source', 'node'] } },
  });

  try {
    const [composeMod, mediaMod, siteRuntimeMod, skillCliMod, templatesMod, samplesMod] =
      await Promise.all([
        vite.ssrLoadModule('/packages/compose/src/index.ts'),
        vite.ssrLoadModule('/packages/media/src/index.ts'),
        vite.ssrLoadModule('/packages/site-runtime/src/index.ts'),
        vite.ssrLoadModule('/packages/skill-cli/src/index.ts'),
        vite.ssrLoadModule('/packages/templates/src/index.ts'),
        vite.ssrLoadModule('/apps/studio/src/server/preview-samples/index.ts'),
      ]);
    return {
      vite,
      kernel: {
        createBlockSourceSnapshot: composeMod.createBlockSourceSnapshot,
        resolvePageBlocks: composeMod.resolvePageBlocks,
        createBlockPageView: composeMod.createBlockPageView,
        sha256Hex: mediaMod.sha256Hex,
        renderBlockPage: siteRuntimeMod.renderBlockPage,
        createNodeResourceSource: skillCliMod.createNodeResourceSource,
        loadRuntimeVendors: skillCliMod.loadRuntimeVendors,
        RUNTIME_VENDORS_ENV: skillCliMod.RUNTIME_VENDORS_ENV,
        loadStyleFamily: templatesMod.loadStyleFamily,
        loadBlock: templatesMod.loadBlock,
        blockResourceView: templatesMod.blockResourceView,
        assembleBlockPreviewSample: samplesMod.assembleBlockPreviewSample,
      },
    };
  } catch (error) {
    await vite.close();
    throw error;
  }
}

/**
 * 计算指定变体的缩略图相对路径与磁盘落点。
 * default 变体沿用根目录 `thumb-dark.webp` / `thumb-light.webp`，
 * 非 default 变体落到 `variants/<variantId>/thumb-{dark,light}.webp`（JSON 中一律使用 `/`）。
 * @param {string} blockDir
 * @param {string} variantId
 */
export function resolveVariantThumbSpec(blockDir, variantId) {
  const isDefault = variantId === 'default';
  const darkRel = isDefault ? 'thumb-dark.webp' : `variants/${variantId}/thumb-dark.webp`;
  const lightRel = isDefault ? 'thumb-light.webp' : `variants/${variantId}/thumb-light.webp`;
  const darkPath = isDefault
    ? join(blockDir, 'thumb-dark.webp')
    : join(blockDir, 'variants', variantId, 'thumb-dark.webp');
  const lightPath = isDefault
    ? join(blockDir, 'thumb-light.webp')
    : join(blockDir, 'variants', variantId, 'thumb-light.webp');
  return { isDefault, darkRel, lightRel, darkPath, lightPath };
}

/**
 * 判断指定变体是否已有完整的双底色缩略图产物与 manifest preview 记录。
 * @param {string} blockDir
 * @param {Record<string, any>} rawManifest
 * @param {string} variantId
 * @param {(path: string) => boolean} [fileExists]
 */
export function hasExistingVariantThumbs(
  blockDir,
  rawManifest,
  variantId,
  fileExists = existsSync,
) {
  const spec = resolveVariantThumbSpec(blockDir, variantId);
  if (!fileExists(spec.darkPath) || !fileExists(spec.lightPath)) {
    return false;
  }
  if (spec.isDefault) {
    return (
      rawManifest?.preview?.thumbnailDark === spec.darkRel &&
      rawManifest?.preview?.thumbnailLight === spec.lightRel
    );
  }
  const variantEntry = Array.isArray(rawManifest?.variants)
    ? rawManifest.variants.find((item) => item?.id === variantId)
    : undefined;
  return (
    variantEntry?.preview?.thumbnailDark === spec.darkRel &&
    variantEntry?.preview?.thumbnailLight === spec.lightRel
  );
}

/**
 * 将单个变体的缩略图 preview 信息写入克隆后的 manifest 对象，并重算顶层 digest。
 * @param {Record<string, any>} manifestObj
 * @param {string} variantId
 * @param {string} [sourceViewport]
 */
export function applyVariantPreviewToManifest(
  manifestObj,
  variantId,
  sourceViewport = 'desktop-1280',
) {
  const spec = resolveVariantThumbSpec('', variantId);
  const next = structuredClone(manifestObj);
  const previewPatch = {
    thumbnail: spec.darkRel,
    thumbnailDark: spec.darkRel,
    thumbnailLight: spec.lightRel,
    sourceViewport,
  };
  if (spec.isDefault) {
    next.preview = {
      ...(next.preview ?? {}),
      ...previewPatch,
    };
  } else {
    const variantEntry = Array.isArray(next.variants)
      ? next.variants.find((item) => item?.id === variantId)
      : undefined;
    if (!variantEntry) {
      throw new Error(`Variant "${variantId}" not found in manifest`);
    }
    variantEntry.preview = {
      ...(variantEntry.preview ?? {}),
      ...previewPatch,
    };
  }
  if (typeof next.digest === 'string') {
    next.digest = computeManifestDigest(next);
  }
  return next;
}

/**
 * 执行批量双底色缩略图截取主流程。
 * @param {{
 *   targetRoot?: string;
 *   repoRoot?: string;
 *   family?: 'all' | 'swiss-editorial' | 'soft-minimal';
 *   blocks?: readonly string[];
 *   variants?: readonly string[];
 *   concurrency?: number;
 *   skipExisting?: boolean;
 *   refreshDigests?: boolean;
 *   onProgress?: (info: { done: number; total: number; familyId: string; blockId: string; variantId: string; skipped: boolean }) => void;
 * }} [options]
 */
export async function captureBlockThumbs(options = {}) {
  const codeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const targetRoot = options.targetRoot ?? codeRoot;
  const familyArg = options.family ?? 'all';
  const targetFamilies = familyArg === 'all' ? [...SUPPORTED_FAMILIES] : [familyArg];
  const blockFilter = options.blocks ? new Set(options.blocks) : null;
  const variantFilter = options.variants ? new Set(options.variants) : null;
  const concurrency = options.concurrency ?? 4;
  const skipExisting = options.skipExisting ?? false;
  const shouldRefreshDigests = options.refreshDigests ?? true;

  const requireFromMedia = createRequire(join(codeRoot, 'packages', 'media', 'package.json'));
  const sharp = requireFromMedia('sharp');

  const { vite, kernel } = await loadKernelModules(codeRoot);
  const server = await startMemoryPreviewServer();
  let browser;

  try {
    const vendorDir =
      process.env[kernel.RUNTIME_VENDORS_ENV] ??
      join(codeRoot, 'apps', 'site-runtime', 'runtime-vendors');
    const vendorRoots = existsSync(vendorDir) ? [vendorDir] : [];
    const runtimeVendors =
      vendorRoots.length > 0 ? await kernel.loadRuntimeVendors(vendorRoots) : undefined;

    /** @type {Array<{ familyId: string; familyDir: string; familyDigest: string; source: any; familyFonts: any[]; blockId: string; version: string; variantId: string }>} */
    const tasks = [];
    /** @type {Map<string, { remaining: number; variantOrder: string[]; capturedVariants: string[] }>} */
    const blockCompletion = new Map();

    for (const familyId of targetFamilies) {
      const familyDir = join(targetRoot, 'apps', 'site-runtime', 'style-families', familyId);
      const source = kernel.createNodeResourceSource(familyDir);
      const familyResult = await kernel.loadStyleFamily(source);
      if (!familyResult.ok) {
        throw new Error(
          `Failed to load style family "${familyId}": ${JSON.stringify(familyResult.diagnostics)}`,
        );
      }
      const family = familyResult.value;
      for (const entry of family.blocks) {
        if (
          blockFilter !== null &&
          !blockFilter.has(entry.id) &&
          !blockFilter.has(`${familyId}:${entry.id}`)
        ) {
          continue;
        }
        const blockDir = join(familyDir, 'blocks', entry.id, entry.version);
        const blockJsonPath = join(blockDir, 'block.json');
        /** @type {string[]} */
        let declaredVariantIds = ['default'];
        if (existsSync(blockJsonPath)) {
          const rawManifest = JSON.parse(readFileSync(blockJsonPath, 'utf8'));
          if (Array.isArray(rawManifest.variants) && rawManifest.variants.length > 0) {
            declaredVariantIds = rawManifest.variants
              .map((item) => (typeof item?.id === 'string' ? item.id : null))
              .filter((item) => item !== null);
          }
        }
        if (declaredVariantIds.length === 0) {
          declaredVariantIds = ['default'];
        }
        const selectedVariantIds = declaredVariantIds.filter((variantId) => {
          if (variantFilter === null) {
            return true;
          }
          return (
            variantFilter.has(variantId) ||
            variantFilter.has(`${entry.id}:${variantId}`) ||
            variantFilter.has(`${familyId}:${entry.id}:${variantId}`)
          );
        });
        if (selectedVariantIds.length === 0) {
          continue;
        }
        blockCompletion.set(blockJsonPath, {
          remaining: selectedVariantIds.length,
          variantOrder: selectedVariantIds,
          capturedVariants: [],
        });
        for (const variantId of selectedVariantIds) {
          tasks.push({
            familyId,
            familyDir,
            familyDigest: family.digest,
            source,
            familyFonts: family.fonts,
            blockId: entry.id,
            version: entry.version,
            variantId,
          });
        }
      }
    }

    if (tasks.length === 0) {
      return { captured: 0, skipped: 0, failed: [], total: 0 };
    }

    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath === undefined ? {} : { executablePath }),
    });

    const poolSize = Math.min(concurrency, tasks.length);
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      locale: 'zh-CN',
    });
    // 硬隔离：严禁产生任何外网请求
    await context.route('**/*', (route) => {
      if (route.request().url().startsWith(server.baseUrl)) {
        return route.continue();
      }
      return route.abort();
    });

    const pages = await Promise.all(Array.from({ length: poolSize }, () => context.newPage()));

    let cursor = 0;
    let doneCount = 0;
    let capturedCount = 0;
    let skippedCount = 0;
    /** @type {Array<{ familyId: string; blockId: string; variantId: string; error: string }>} */
    const failed = [];

    const runWorker = async (workerIndex) => {
      const page = pages[workerIndex];
      while (true) {
        const currentIndex = cursor;
        cursor += 1;
        if (currentIndex >= tasks.length) {
          break;
        }
        const task = tasks[currentIndex];
        const blockDir = join(task.familyDir, 'blocks', task.blockId, task.version);
        const blockJsonPath = join(blockDir, 'block.json');
        const thumbSpec = resolveVariantThumbSpec(blockDir, task.variantId);
        const completion = blockCompletion.get(blockJsonPath);

        try {
          if (skipExisting && existsSync(blockJsonPath)) {
            const rawManifest = JSON.parse(readFileSync(blockJsonPath, 'utf8'));
            if (hasExistingVariantThumbs(blockDir, rawManifest, task.variantId)) {
              skippedCount += 1;
              doneCount += 1;
              options.onProgress?.({
                done: doneCount,
                total: tasks.length,
                familyId: task.familyId,
                blockId: task.blockId,
                variantId: task.variantId,
                skipped: true,
              });
              continue;
            }
          }

          const loaded = await kernel.loadBlock(task.source, {
            blockId: task.blockId,
            version: task.version,
            variantId: task.variantId,
          });
          if (!loaded.ok) {
            throw new Error(`loadBlock failed: ${JSON.stringify(loaded.diagnostics)}`);
          }

          const bundle = loaded.value;
          const resource = kernel.blockResourceView(bundle, {
            admission: 'production-approved',
            familyDigest: task.familyDigest,
            adapterVersion: bundle.manifest.provenance.adapted?.adapterVersion ?? 'native',
          });

          /** @type {Record<string, any>} */
          const runtimeFiles = {};
          for (const usedFont of bundle.manifest.fonts) {
            const font = task.familyFonts.find((candidate) => candidate.id === usedFont.id);
            if (!font) continue;
            const bytes = await task.source.readFile(font.path);
            if (bytes !== null) {
              runtimeFiles[font.path] = {
                kind: 'font',
                bytes,
                sha256: font.sha256,
                path: `assets/${font.sha256}.${font.path.split('.').at(-1) ?? 'woff2'}`,
              };
            }
          }

          const darkFiles = buildTonePreviewFiles({
            kernel,
            bundle,
            resource,
            runtimeFiles,
            runtimeVendors,
            tone: 'dark',
          });
          const darkWebp = await captureToneWebp({
            page,
            sharp,
            server,
            jobId: `${task.familyId}-${task.blockId}-${task.variantId}-dark-${String(currentIndex)}`,
            files: darkFiles,
          });

          const lightFiles = buildTonePreviewFiles({
            kernel,
            bundle,
            resource,
            runtimeFiles,
            runtimeVendors,
            tone: 'light',
          });
          const lightWebp = await captureToneWebp({
            page,
            sharp,
            server,
            jobId: `${task.familyId}-${task.blockId}-${task.variantId}-light-${String(currentIndex)}`,
            files: lightFiles,
          });

          mkdirSync(dirname(thumbSpec.darkPath), { recursive: true });
          mkdirSync(dirname(thumbSpec.lightPath), { recursive: true });
          writeFileSync(thumbSpec.darkPath, darkWebp);
          writeFileSync(thumbSpec.lightPath, lightWebp);
          completion?.capturedVariants.push(task.variantId);

          capturedCount += 1;
          doneCount += 1;
          options.onProgress?.({
            done: doneCount,
            total: tasks.length,
            familyId: task.familyId,
            blockId: task.blockId,
            variantId: task.variantId,
            skipped: false,
          });
        } catch (error) {
          failed.push({
            familyId: task.familyId,
            blockId: task.blockId,
            variantId: task.variantId,
            error: error instanceof Error ? error.message : String(error),
          });
          doneCount += 1;
        } finally {
          if (completion) {
            completion.remaining -= 1;
            if (completion.remaining === 0 && completion.capturedVariants.length > 0) {
              try {
                const capturedSet = new Set(completion.capturedVariants);
                let manifestObj = JSON.parse(readFileSync(blockJsonPath, 'utf8'));
                let manifestChanged = false;
                for (const vid of completion.variantOrder) {
                  if (capturedSet.has(vid)) {
                    const spec = resolveVariantThumbSpec('', vid);
                    const currentPreview = spec.isDefault
                      ? manifestObj.preview
                      : Array.isArray(manifestObj.variants)
                        ? manifestObj.variants.find((item) => item?.id === vid)?.preview
                        : undefined;
                    const alreadyMatches =
                      currentPreview?.thumbnail === spec.darkRel &&
                      currentPreview?.thumbnailDark === spec.darkRel &&
                      currentPreview?.thumbnailLight === spec.lightRel &&
                      currentPreview?.sourceViewport === 'desktop-1280';
                    if (!alreadyMatches) {
                      manifestObj = applyVariantPreviewToManifest(manifestObj, vid, 'desktop-1280');
                      manifestChanged = true;
                    }
                  }
                }
                if (manifestChanged) {
                  writeFileSync(blockJsonPath, await formatJson(manifestObj), 'utf8');
                }
              } catch (flushError) {
                failed.push({
                  familyId: task.familyId,
                  blockId: task.blockId,
                  variantId: task.variantId,
                  error: flushError instanceof Error ? flushError.message : String(flushError),
                });
              }
            }
          }
        }
      }
    };

    await Promise.all(Array.from({ length: poolSize }, (_, index) => runWorker(index)));
    await context.close();

    let digestResult = null;
    if (shouldRefreshDigests && capturedCount > 0 && failed.length === 0) {
      digestResult = await refreshBlockDigests({
        repoRoot: targetRoot,
        family: familyArg,
        check: false,
      });
    }

    return {
      captured: capturedCount,
      skipped: skippedCount,
      failed,
      total: tasks.length,
      digestResult,
    };
  } finally {
    if (browser) {
      await browser.close();
    }
    await server.close();
    await vite.close();
  }
}

const isDirectInvocation =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectInvocation) {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `capture-block-thumbs: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(2);
  }

  const startedAt = Date.now();
  const result = await captureBlockThumbs({
    ...parsed,
    onProgress({ done, total, familyId, blockId, variantId, skipped }) {
      const label =
        variantId && variantId !== 'default'
          ? `${familyId}/${blockId}@${variantId}`
          : `${familyId}/${blockId}`;
      if (skipped) {
        if (done === total || done % 25 === 0) {
          process.stdout.write(
            `[capture-block-thumbs] (${String(done)}/${String(total)}) skipped ${label}\n`,
          );
        }
        return;
      }
      process.stdout.write(
        `[capture-block-thumbs] (${String(done)}/${String(total)}) captured ${label}\n`,
      );
    },
  });

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (result.failed.length > 0) {
    process.stderr.write(
      `[capture-block-thumbs] FAILED (${String(result.failed.length)}/${String(result.total)}) in ${elapsedSec}s:\n`,
    );
    for (const item of result.failed) {
      const label =
        item.variantId && item.variantId !== 'default'
          ? `${item.familyId}/${item.blockId}@${item.variantId}`
          : `${item.familyId}/${item.blockId}`;
      process.stderr.write(`  - ${label}: ${item.error}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(
    `[capture-block-thumbs] DONE in ${elapsedSec}s: captured=${String(result.captured)}, skipped=${String(result.skipped)}, total=${String(result.total)}\n`,
  );
  process.exit(0);
}
