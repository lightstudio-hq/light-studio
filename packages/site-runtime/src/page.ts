import { pickLocalizedText, resolveLocale, t } from '@psb/i18n';
import type {
  ComposedCatalogEntry,
  ComposedImage,
  ComposedModuleData,
  ComposedPage,
  ComposedSite,
  ComposedWork,
  Localized,
  Module,
  RenderedPage,
} from '@psb/core-schema';
import { pageArtifactPath } from '@psb/core-schema';
import type { TemplateBundle } from '@psb/templates';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';

import { create } from './element.js';
import { resolveHref } from './href.js';
import { ok } from './result.js';
import type { Result } from './result.js';
import type { RenderContext } from './render-context.js';
import { runRendererScript } from './sandbox.js';
import { fillSlots } from './slots.js';
import { buildSrcset } from './srcset.js';

/**
 * 页面渲染（packages.md §5.9；D-072 的 React 例外）。
 *
 * 只做「把已解好的内容摆进版式」：不读盘、不取时间、不读随机数。链接一律走
 * `resolveHref`（build-output.md §8 的唯一实现），标记只用 `data-slot` 钩子与
 * 内置预设的 `tpl-*` 类（template-contract §6/§7），保证同一份 HTML 在两套预设下都能被样式命中。
 */

/** 图片源集的固定 `sizes`（契约留给预设，template-contract §8）；内置预设用这条保守值。 */
const IMAGE_SIZES = '(min-width: 767px) 50vw, 100vw';

/** 空列表占位文案（template-contract §6.1 的 `list.empty` 语义；键归 i18n）。 */
const EMPTY_MESSAGE_KEY = 'ui.state.empty';

const FRAME_CLASSES = 'tpl-frame tpl-frame-wide tpl-item-media';
const CAPTION_CLASSES = 'tpl-caption tpl-item-caption';
const LIST_CLASSES = 'tpl-grid tpl-stack';

type SlotKind =
  | 'site.header'
  | 'site.nav'
  | 'page.hero'
  | 'page.body'
  | 'page.aside'
  | 'page.footer'
  | 'detail.meta'
  | 'detail.gallery'
  | 'list.item'
  | 'list.empty';

interface DocumentInput {
  site: ComposedSite;
  page: ComposedPage;
  ctx: RenderContext;
}

function message(key: string, ctx: RenderContext, params?: Record<string, string>): string {
  return t(key, params, resolveLocale(ctx.locale));
}

/** `Localized<T>` 的三级回退：目标语言（含 BCP-47 同源回退）→ 内容源语言 → 第一个有值的键。 */
function localized(
  value: Localized<string> | undefined,
  ctx: Pick<RenderContext, 'locale' | 'sourceLocale'>,
): string {
  return pickLocalizedText(value, ctx.locale, {
    sourceLocale: ctx.sourceLocale,
    allowEmpty: true,
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function internalHref(from: string, to: string, ctx: RenderContext): string {
  return resolveHref({ from, to, basePath: ctx.basePath });
}

function homePage(site: ComposedSite): ComposedPage | undefined {
  return site.pages.find((page) => page.kind === 'page' && page.path === 'index.html');
}

/** 导航来自 `ComposedSite.navigation`（`Project.navigation` 的投影）：渲染层不排序、不筛页。 */
function navElement(site: ComposedSite, page: ComposedPage, ctx: RenderContext): ReactElement {
  const links = site.navigation.map((entry) =>
    create(
      'a',
      {
        key: entry.pageId,
        className: 'tpl-link',
        href: internalHref(page.path, entry.path, ctx),
      },
      localized(entry.label, ctx),
    ),
  );
  return create('nav', { className: 'tpl-nav' }, links);
}

function headerSlot(input: DocumentInput): ReactElement {
  const { site, page, ctx } = input;
  const home = homePage(site);
  const brand = create(
    'a',
    {
      className: 'tpl-brand tpl-link',
      href: internalHref(page.path, home?.path ?? 'index.html', ctx),
    },
    site.manifest.site.name,
  );
  return create('header', { 'data-slot': 'site.header' }, brand, navElement(site, page, ctx));
}

function navSlot(input: DocumentInput): ReactElement {
  return create('div', { 'data-slot': 'site.nav' }, navElement(input.site, input.page, input.ctx));
}

function heroSlot(input: DocumentInput): ReactElement {
  const { page, ctx } = input;
  const intro = localized(page.page?.intro, ctx);
  return create(
    'section',
    { 'data-slot': 'page.hero' },
    create('p', { className: 'tpl-eyebrow' }, page.kind),
    create('h1', { className: 'tpl-title' }, page.title),
    intro === '' ? null : create('p', { className: 'tpl-lede' }, intro),
  );
}

function footerSlot(input: DocumentInput): ReactElement {
  const { name, author } = input.site.manifest.site;
  return create(
    'footer',
    { 'data-slot': 'page.footer' },
    create('p', { className: 'tpl-caption' }, author === '' ? name : author),
  );
}

/**
 * 参数块（I-12）：参数为空时**不输出参数行**（不是输出空参数带）。
 *
 * G-8（九套统一手法，一处说明）：作品标题块常驻本插槽首部——`ComposedPage.title`
 * 此前只进 `<title>`，详情正文没有页题。标题来自 Work.title（必填非空），所以容器
 * 不再因「参数为空」整体缺席；I-12 的口径落在参数行（空则零行），不落标题块。
 */
function detailMetaSlot(input: DocumentInput): ReactElement {
  const fields = input.page.work?.customFields ?? [];
  return create(
    'div',
    { 'data-slot': 'detail.meta' },
    create('h1', { className: 'tpl-title' }, input.page.title),
    fields.map((field) =>
      create('p', { key: field.key, className: 'tpl-caption' }, `${field.label}: ${field.value}`),
    ),
  );
}

function imageMarkup(image: ComposedImage, src: string, srcset: string): string {
  const attributes = [
    `src="${escapeHtml(src)}"`,
    `alt="${escapeHtml(image.alt)}"`,
    `width="${String(image.width)}"`,
    `height="${String(image.height)}"`,
    'loading="lazy"',
    'decoding="async"',
    'style="display:block;width:100%;height:auto"',
    srcset,
  ];
  return `<img ${attributes.filter((attribute) => attribute !== '').join(' ')}>`;
}

/**
 * 一张图的固定媒体框：没有文件时只留 `data-asset-id` 容器，绝不引用不存在的路径（§8）。
 *
 * 图片路径和页面链接走**同一个** `resolveHref`（`build-output.md` §8 的唯一实现）：
 * 清单里是产物根相对路径（`assets/<sha12>-<w>.<ext>`），嵌到 `<slug>/index.html` 里必须
 * 按页面深度推成相对路径（或接 `basePath`），否则子目录页面会去 `<slug>/assets/` 找图。
 */
function mediaFrame(
  image: ComposedImage | null,
  className: string,
  input: DocumentInput,
): ReactElement | null {
  if (image === null) {
    return null;
  }
  const { page, ctx } = input;
  const files = image.files.map((file) => ({
    ...file,
    path: internalHref(page.path, file.path, ctx),
  }));
  const primary = [...files].sort((left, right) => left.w - right.w)[0];
  if (primary === undefined) {
    return create('div', {
      className,
      'data-asset-id': image.assetId,
      'aria-label': image.alt,
      role: 'img',
    });
  }
  const srcset = buildSrcset({ files, sizes: IMAGE_SIZES });
  return create('div', {
    className,
    dangerouslySetInnerHTML: { __html: imageMarkup(image, primary.path, srcset) },
  });
}

function workItem(work: ComposedWork, input: DocumentInput): ReactElement {
  const { page, ctx } = input;
  const media = mediaFrame(work.cover, FRAME_CLASSES, input);
  const href = work.detailPath === null ? null : internalHref(page.path, work.detailPath, ctx);
  return create(
    'figure',
    { key: work.work.id, className: 'tpl-item' },
    href === null ? media : create('a', { className: 'tpl-link', href }, media),
    create('figcaption', { className: CAPTION_CLASSES }, work.work.title),
  );
}

function worksList(works: readonly ComposedWork[], input: DocumentInput): ReactElement | null {
  if (works.length === 0) {
    return null;
  }
  return create('div', { className: LIST_CLASSES }, ...works.map((work) => workItem(work, input)));
}

function catalogEntry(
  entry: ComposedCatalogEntry,
  index: number,
  input: DocumentInput,
): ReactElement {
  const { page, ctx } = input;
  // §5：`missing` 目标（targetPath 为 null）不得渲染成可点链接。
  const title =
    entry.targetPath === null
      ? create('p', { className: CAPTION_CLASSES }, entry.title)
      : create(
          'a',
          {
            className: `tpl-link ${CAPTION_CLASSES}`,
            href: internalHref(page.path, entry.targetPath, ctx),
          },
          entry.title,
        );
  return create(
    'article',
    { key: `${entry.title}-${String(index)}`, className: 'tpl-item' },
    mediaFrame(entry.image, FRAME_CLASSES, input),
    title,
    entry.showCount && entry.count !== null
      ? create('span', { className: 'tpl-count' }, String(entry.count))
      : null,
    entry.intro === '' ? null : create('p', { className: CAPTION_CLASSES }, entry.intro),
  );
}

function catalogBlock(
  entries: readonly ComposedCatalogEntry[],
  input: DocumentInput,
): ReactElement | null {
  if (entries.length === 0) {
    return null;
  }
  return create(
    'div',
    { className: LIST_CLASSES },
    ...entries.map((entry, index) => catalogEntry(entry, index, input)),
  );
}

function emptyMessage(ctx: RenderContext): ReactElement {
  return create('p', { className: 'tpl-empty' }, message(EMPTY_MESSAGE_KEY, ctx));
}

function moduleDataOf(page: ComposedPage, type: Module['type']): ComposedModuleData | undefined {
  return page.moduleData.find((data) => data.type === type);
}

/** 一个模块一种结构：catalog → 目录项；section/gallery → 作品列表（§5）。 */
function renderModule(module: Module, input: DocumentInput): ReactElement {
  const data = moduleDataOf(input.page, module.type);
  if (module.type === 'catalog') {
    return create(
      'section',
      { className: 'tpl-stack' },
      catalogBlock(data?.entries ?? [], input) ?? emptyMessage(input.ctx),
    );
  }
  const intro = module.type === 'section' ? localized(module.intro, input.ctx) : '';
  return create(
    'section',
    { className: 'tpl-stack' },
    create('h2', { className: 'tpl-title' }, module.title),
    intro === '' ? null : create('p', { className: 'tpl-lede' }, intro),
    worksList(data?.works ?? [], input) ?? emptyMessage(input.ctx),
  );
}

/**
 * 详情相册：渲染本页作品（`page.work`）的**全组图序列**（单图一张、组照成员按序，
 * G-1——数据面由 compose 注入本页 `moduleData`，此前恒空导致详情页无图）；找不到
 * 本页作品时回退模块数据里的第一组（与旧口径一致）。
 */
function detailGallerySlot(input: DocumentInput): ReactElement | null {
  const { page } = input;
  const works = page.moduleData.flatMap((data) => data.works);
  const scoped =
    page.work === null ? works : works.filter((work) => work.work.id === page.work?.id);
  const source = scoped.length > 0 ? scoped : works;
  const figures = source.flatMap((work) =>
    work.images.map((image, index) =>
      create(
        'figure',
        { key: `${work.work.id}-${image.assetId}-${String(index)}`, className: 'tpl-item' },
        mediaFrame(image, FRAME_CLASSES, input),
      ),
    ),
  );
  if (figures.length === 0) {
    return null;
  }
  return create('div', { 'data-slot': 'detail.gallery', className: 'tpl-stack' }, figures);
}

function slotElement(
  slot: SlotKind,
  modules: readonly Module[],
  input: DocumentInput,
): ReactElement | null {
  switch (slot) {
    case 'site.header':
      return headerSlot(input);
    case 'site.nav':
      return navSlot(input);
    case 'page.hero':
      return heroSlot(input);
    case 'page.body':
      return bodySlot(modules, input);
    case 'page.aside':
      return asideSlot(modules, input);
    case 'page.footer':
      return footerSlot(input);
    case 'detail.meta':
      return detailMetaSlot(input);
    case 'detail.gallery':
      return detailGallerySlot(input);
    case 'list.item':
    case 'list.empty':
      return null;
  }
}

/** `page.body`：模块按 `Page.modules` 顺序渲染；一个都没接受时给 `list.empty` 占位。 */
function bodySlot(modules: readonly Module[], input: DocumentInput): ReactElement {
  const content: ReactNode[] =
    modules.length === 0
      ? [emptyMessage(input.ctx)]
      : modules.map((module) => renderModule(module, input));
  return create('div', { 'data-slot': 'page.body' }, ...content);
}

/** `page.aside` 只接 `catalog`（§6.1）：渲染目录块的短列表，不做二次筛选或重排。 */
function asideSlot(modules: readonly Module[], input: DocumentInput): ReactElement {
  const blocks = modules.flatMap((module) =>
    module.type === 'catalog'
      ? [catalogBlock(moduleDataOf(input.page, 'catalog')?.entries ?? [], input)]
      : [],
  );
  const content = blocks.filter((block): block is ReactElement => block !== null);
  return create(
    'aside',
    { 'data-slot': 'page.aside', className: 'tpl-stack' },
    ...(content.length === 0 ? [emptyMessage(input.ctx)] : content),
  );
}

/**
 * 某语言同一实体的产物路径（**带语言目录段**，dist 根相对）：alternate 的目标在
 * 各语言自己的子树里（`<locale>/…`，build-output.md §2 目录树、ADR-0017 / D-079），
 * 空地址按首页处理。此前不拼语言段，zh 页的 `hrefLang="en"` 会指回本语言产物。
 */
function localeArtifactPath(locale: string, address: string): string {
  return `${locale}/${pageArtifactPath(address === '' ? 'index' : address)}`;
}

function escapeStyleText(text: string): string {
  return text.replace(/<\/style/giu, '<\\/style');
}

function alternateLinks(page: ComposedPage, ctx: RenderContext): ReactElement[] {
  const distinctLocales = new Set(page.hreflang.map((entry) => entry.locale));
  const useLocalePrefix = distinctLocales.size > 1 || ctx.hreflangBasePath !== undefined;
  const hrefCtx =
    ctx.hreflangBasePath === undefined ? ctx : { ...ctx, basePath: ctx.hreflangBasePath };
  return page.hreflang.map((entry) =>
    create('link', {
      key: `${entry.locale}-${entry.address}`,
      rel: 'alternate',
      hrefLang: entry.locale,
      // 多语言或显式 hreflangBasePath 时 from / to 都用 dist 根相对（拼语言段）；
      // 单语言时保持页自身相对路径，避免生成不存在的 `<locale>/...` 目录。
      href: internalHref(
        useLocalePrefix ? `${page.locale}/${page.path}` : page.path,
        useLocalePrefix
          ? localeArtifactPath(entry.locale, entry.address)
          : pageArtifactPath(entry.address === '' ? 'index' : entry.address),
        hrefCtx,
      ),
    }),
  );
}

/** `:root` 令牌块：`ctx.tokenNames` ∩ 模板 `tokens.defaults`，只输出交集中的变量。 */
function tokenStyle(
  ctx: RenderContext,
  defaults: Record<string, string> | undefined,
): ReactElement | null {
  if (defaults === undefined) {
    return null;
  }
  const declarations = ctx.tokenNames.flatMap((name) => {
    const value = defaults[name];
    return value === undefined ? [] : [`${name}: ${value};`];
  });
  if (declarations.length === 0) {
    return null;
  }
  return create('style', {
    dangerouslySetInnerHTML: { __html: escapeStyleText(`:root{${declarations.join('')}}`) },
  });
}

function headElement(input: DocumentInput, bundle: TemplateBundle): ReactElement {
  const { page, ctx } = input;
  return create(
    'head',
    null,
    create('meta', { charSet: 'utf-8' }),
    create('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
    create('title', null, page.title),
    page.indexable ? null : create('meta', { name: 'robots', content: 'noindex' }),
    ...alternateLinks(page, ctx),
    ...bundle.styles.map((style) =>
      create('style', {
        key: style.path,
        dangerouslySetInnerHTML: { __html: escapeStyleText(style.text) },
      }),
    ),
    tokenStyle(ctx, bundle.manifest.tokens.defaults),
  );
}

/**
 * 渲染脚本的数据面（template-contract §12；ADR-0018 / D-084）：`ComposedPage` 的**全量 JSON
 * 投影**，另加既有的 `site` / `ctx` 两个命名空间（沿用原字段名，不另造名字）。
 *
 * 三条纪律都不在这里实现，这里只取数：
 * 1. JSON-only：不裁剪、不改写；一旦混进函数、类实例、路径对象、Buffer 等不可序列化的宿主
 *    引用，由 `runRendererScript` 统一报 `template.renderer_invalid`（`reason: 'data.not-serializable'`），
 *    本函数**不降级**（不剔除字段、不回退错误）。
 * 2. 快照语义：深拷贝在沙箱边界完成（`sandbox.ts`：宿主 `JSON.stringify` → vm 内 `JSON.parse`），
 *    模板改 `data` 不回流到调用方持有的对象。
 * 3. 不做二次裁剪或重排：导航、计数等投影已在 `compose` 侧完成（D-078 / D-080），
 *    `compose` 给什么就传什么。
 */
function rendererData(input: DocumentInput): ComposedPage & {
  site: Pick<ComposedSite, 'locale' | 'sourceLocale' | 'preset' | 'basePath'> & {
    name: string;
    author: string;
  };
  ctx: RenderContext;
} {
  const { site, page, ctx } = input;
  return {
    ...page,
    site: {
      locale: site.locale,
      sourceLocale: site.sourceLocale,
      preset: site.preset,
      basePath: site.basePath,
      name: site.manifest.site.name,
      author: site.manifest.site.author,
    },
    ctx: { ...ctx },
  };
}

/** 未映射模块（§10.3）：不删不改，兜底渲染并标 `data-unmapped="true"`。 */
function unmappedBlock(modules: readonly Module[], input: DocumentInput): ReactElement | null {
  if (modules.length === 0) {
    return null;
  }
  return create(
    'section',
    { 'data-unmapped': 'true', className: 'tpl-stack' },
    ...modules.map((module) => renderModule(module, input)),
  );
}

function documentElement(
  input: DocumentInput,
  assignments: readonly { slot: string; modules: Module[] }[],
  bundle: TemplateBundle,
  rendererHtml: string | null,
): ReactElement {
  const accepted = new Set<Module>(assignments.flatMap((assignment) => assignment.modules));
  const unmapped = input.page.modules.filter((module) => !accepted.has(module));
  const children: ReactNode[] = assignments.flatMap(
    (assignment) => slotElement(assignment.slot as SlotKind, assignment.modules, input) ?? [],
  );
  children.push(unmappedBlock(unmapped, input));
  if (rendererHtml !== null) {
    children.push(
      create('div', {
        'data-renderer': bundle.manifest.templateId,
        dangerouslySetInnerHTML: { __html: rendererHtml },
      }),
    );
  }
  return create(
    'html',
    { lang: input.ctx.locale },
    headElement(input, bundle),
    create('body', { className: 'tpl-canvas' }, ...children),
  );
}

/** 见 packages.md §5.9：渲染一页，返回整页 HTML（含 `<!doctype html>`）。 */
export async function renderPage(input: {
  site: ComposedSite;
  bundle: TemplateBundle;
  page: ComposedPage;
  ctx: RenderContext;
}): Promise<Result<RenderedPage>> {
  const { site, bundle, page, ctx } = input;
  const filled = fillSlots(bundle, page);
  if (!filled.ok) {
    return filled;
  }

  const document: DocumentInput = { site, page, ctx };
  let rendererHtml: string | null = null;
  if (bundle.rendererScript !== undefined) {
    const rendered = await runRendererScript(bundle.rendererScript, rendererData(document), {
      templateId: bundle.manifest.templateId,
    });
    if (!rendered.ok) {
      return rendered;
    }
    rendererHtml = rendered.value;
  }

  const markup = renderToStaticMarkup(
    documentElement(document, filled.value, bundle, rendererHtml),
  );
  return ok({ kind: page.kind, path: page.path, html: `<!doctype html>\n${markup}` });
}
