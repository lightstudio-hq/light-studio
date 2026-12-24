import type {
  AntiTheftSettings,
  AssetArtifact,
  BlockClickAction,
  BlockSourceSnapshot,
  HreflangEntry,
  LocaleSwitcherMode,
  PageArtifactKind,
  PageHeadingMode,
  ResolvedPageBlocks,
  Sha256Hex,
  SiteManifestV2,
  SiteTheme,
} from '@psb/core-schema';
import {
  SiteManifestV2Schema,
  pageArtifactPath,
  resolveLocaleSwitcherMode,
} from '@psb/core-schema';
import { computeSourceFingerprints } from './fingerprints.js';
import {
  localized as resolveLocalizedValue,
  matchLocalizedTargetOnly,
  resolveEntityTitle,
  resolveFooterLinks,
  type ResolvedFooterLinkItem,
} from './block-inputs.js';
import { blockPageArtifactInputs } from './page-artifact.js';

export interface BlockPageView {
  readonly id: string;
  readonly kind: PageArtifactKind;
  readonly title: string;
  readonly intro: string;
  readonly address: string;
  readonly path: string;
  readonly locale: string;
  readonly sourceLocale: string;
  readonly basePath: string;
  readonly hreflangBasePath?: string;
  readonly locales?: readonly string[] | undefined;
  readonly localeSwitcher?: LocaleSwitcherMode | undefined;
  readonly siteName: string;
  readonly footer: string;
  readonly footerLinks?: readonly ResolvedFooterLinkItem[] | undefined;
  readonly navigation: readonly { readonly label: string; readonly address: string }[];
  readonly chrome: { readonly navigation: 'auto' | 'neutral'; readonly footer: 'auto' | 'neutral' };
  readonly theme?: SiteTheme | undefined;
  /** 可选以向后兼容旧构造方；createBlockPageView 显式填充，renderBlockPage 缺省回退为 'auto'。 */
  readonly pageHeading?: PageHeadingMode | undefined;
  readonly hreflang: readonly HreflangEntry[];
  readonly resolved: ResolvedPageBlocks;
  readonly detailFields: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: string;
  }[];
  readonly antiTheft?: AntiTheftSettings | undefined;
  readonly defaultLightbox?: boolean | undefined;
  readonly explicitClickActions?: Readonly<Record<string, BlockClickAction>> | undefined;
  readonly movedTo?: string;
}

export function createBlockPageView(
  snapshot: BlockSourceSnapshot,
  resolved: ResolvedPageBlocks,
): BlockPageView {
  const { project } = snapshot;
  const { locale, pageId } = resolved;
  const page = snapshot.pages.find((candidate) => candidate.id === pageId);
  const work = snapshot.works.find((candidate) => candidate.id === pageId);
  const localized = (value: Readonly<Record<string, string | undefined>>): string =>
    resolveLocalizedValue(value, locale, project.site.sourceLocale);
  const address = project.addresses[locale]?.[pageId];
  if (address === undefined) throw new Error('Unpublished block page');
  const withdrawn = page?.withdrawn ?? work?.withdrawn ?? false;
  const detailPreset = snapshot.pages.find((candidate) => candidate.kind === 'detail-preset');
  const layoutBlocks = page?.layout.blocks ?? detailPreset?.layout.blocks ?? [];
  const explicitClickActions: Record<string, BlockClickAction> = {};
  for (const instance of layoutBlocks) {
    if (instance.source !== 'system' && instance.clickAction !== undefined) {
      explicitClickActions[instance.instanceId] = instance.clickAction;
    }
  }
  return {
    id: pageId,
    kind: withdrawn ? 'withdrawn' : work === undefined ? 'page' : 'detail',
    title:
      page !== undefined
        ? resolveEntityTitle(page.title, page.titleLocalized, locale, project.site.sourceLocale)
        : work !== undefined
          ? resolveEntityTitle(work.title, work.titleLocalized, locale, project.site.sourceLocale)
          : '',
    intro: localized(page?.intro ?? {}),
    address,
    path: pageArtifactPath(address),
    locale,
    sourceLocale: project.site.sourceLocale,
    basePath: project.site.basePath,
    locales: project.site.locales,
    localeSwitcher: resolveLocaleSwitcherMode(project.settings),
    siteName: project.site.name,
    footer: localized(project.site.footer),
    ...(() => {
      const resolvedLinks = resolveFooterLinks(
        project.site.footerLinks,
        locale,
        project.site.sourceLocale,
      );
      return resolvedLinks.length === 0 ? {} : { footerLinks: resolvedLinks };
    })(),
    navigation: project.navigation
      .flatMap((item) => {
        const target = snapshot.pages.find((candidate) => candidate.id === item.pageId);
        const targetAddress = project.addresses[locale]?.[item.pageId];
        return target === undefined ||
          target.withdrawn ||
          target.kind === 'detail-preset' ||
          snapshot.exclude?.pageIds.includes(item.pageId) ||
          targetAddress === undefined
          ? []
          : [
              {
                label:
                  matchLocalizedTargetOnly(item.label, locale) ||
                  matchLocalizedTargetOnly(target.titleLocalized, locale) ||
                  localized(item.label) ||
                  resolveEntityTitle(
                    target.title,
                    target.titleLocalized,
                    locale,
                    project.site.sourceLocale,
                  ),
                address: targetAddress,
                order: item.order,
              },
            ];
      })
      .sort((left, right) => left.order - right.order),
    chrome: page?.layout.chrome ??
      detailPreset?.layout.chrome ?? {
        navigation: 'neutral',
        footer: 'neutral',
      },
    ...(project.site.theme === undefined ? {} : { theme: project.site.theme }),
    pageHeading:
      (page !== undefined ? page.layout.pageHeading : detailPreset?.layout.pageHeading) ?? 'auto',
    hreflang: withdrawn
      ? []
      : project.site.locales.flatMap((language) => {
          const alternate = project.addresses[language]?.[pageId];
          return alternate === undefined ? [] : [{ locale: language, address: alternate }];
        }),
    resolved,
    detailFields: !withdrawn && project.settings.params.enabled ? (work?.customFields ?? []) : [],
    ...(project.settings.mediaProtection?.antiTheft?.enabled === true
      ? { antiTheft: project.settings.mediaProtection.antiTheft }
      : {}),
    defaultLightbox: project.settings.defaultLightbox === true,
    explicitClickActions,
  };
}

export interface BlockManifestPage {
  readonly view: BlockPageView;
  readonly html: string;
  readonly blocks: SiteManifestV2['pages'][number]['blocks'];
  readonly resources: readonly string[];
}

export function finalizeBlockManifest(input: {
  readonly snapshot: BlockSourceSnapshot;
  readonly pages: readonly BlockManifestPage[];
  readonly resources: SiteManifestV2['resources'];
  readonly assets: readonly AssetArtifact[];
  readonly buildId: string;
  readonly locale: string;
  readonly builtAt: string;
  readonly purpose: 'production' | 'review';
  readonly sha256Hex: Sha256Hex;
}): SiteManifestV2 {
  const entries = new Map(
    input.pages
      .flatMap((page) => page.view.resolved.dependencies.entries)
      .map((entry) => [entry.path, entry]),
  );
  const warnings: Record<string, number> = {};
  for (const page of input.pages)
    for (const item of page.view.resolved.diagnostics)
      if (item.severity !== 'error') warnings[item.code] = (warnings[item.code] ?? 0) + 1;
  return SiteManifestV2Schema.parse({
    schemaVersion: 2,
    renderContractVersion: input.snapshot.renderContractVersion,
    purpose: input.purpose,
    toolVersion: input.snapshot.toolVersion,
    buildId: input.buildId,
    builtAt: input.builtAt,
    locale: input.locale,
    sourceLocale: input.snapshot.project.site.sourceLocale,
    styleFamily: input.snapshot.project.site.styleFamily,
    site: {
      name: input.snapshot.project.site.name,
      author: input.snapshot.project.site.author,
      basePath: input.snapshot.project.site.basePath,
    },
    pages: input.pages.map((page) => {
      const bytes = new TextEncoder().encode(page.html);
      return {
        id: page.view.id,
        kind: page.view.kind,
        path: page.view.path,
        address: page.view.address,
        title: page.view.title,
        bytes: bytes.byteLength,
        sha256: input.sha256Hex(bytes),
        ...blockPageArtifactInputs(page.view.resolved),
        indexable: page.view.kind === 'page' || page.view.kind === 'detail',
        hreflang: [...page.view.hreflang],
        blocks: page.blocks,
        resources: [...page.resources],
      };
    }),
    resources: input.resources,
    assets: input.assets,
    sourceFingerprints: computeSourceFingerprints({
      sourceFiles: [...entries.values()],
      toolVersion: input.snapshot.toolVersion,
      renderContractVersion: input.snapshot.renderContractVersion,
      sha256Hex: input.sha256Hex,
    }),
    inputCounts: {
      works: new Set(input.pages.flatMap((page) => page.view.resolved.dependencies.workIds)).size,
      assets: input.assets.length,
      pages: input.pages.length,
      collections: new Set(
        input.pages.flatMap((page) => page.view.resolved.dependencies.collectionIds),
      ).size,
    },
    warnings,
  });
}
