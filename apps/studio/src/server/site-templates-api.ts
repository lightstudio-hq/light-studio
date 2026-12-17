import type { PageKind, PageV2, ProjectV2, SiteTheme } from '@psb/core-schema';
import {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplateSkeleton,
  type LocalizedRecipeText,
} from '@psb/skill-cli';

export interface SiteTemplatePageSummary {
  readonly kind: PageKind;
  readonly title: string;
  readonly blockIds: readonly string[];
}

export interface SiteTemplateSummary {
  readonly id: string;
  readonly category: string;
  readonly name: LocalizedRecipeText;
  readonly description: LocalizedRecipeText;
  readonly styleFamilyId: string;
  readonly defaultTheme: SiteTheme;
  readonly pageCount: number;
  readonly pages: readonly SiteTemplatePageSummary[];
}

export interface SiteTemplatesCatalogPayload {
  readonly templates: readonly SiteTemplateSummary[];
}

const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function probeUlid(index: number): string {
  let n = index;
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix = ULID_ALPHABET[n % 32]! + suffix;
    n = Math.floor(n / 32);
  }
  return `01JPRVTMPL000000000000${suffix}`;
}

let cachedCatalog: SiteTemplatesCatalogPayload | null = null;

/**
 * 返回全部 5 套官方整站起手模板的结构元数据（纯只读、无状态、无需先打开项目）。
 */
export function listSiteTemplatesCatalog(): SiteTemplatesCatalogPayload {
  if (cachedCatalog !== null) {
    return cachedCatalog;
  }

  const templates: SiteTemplateSummary[] = [];
  for (const recipe of SITE_TEMPLATE_RECIPES) {
    let seq = 1;
    const nextId = (): string => probeUlid(seq++);
    const homeId = nextId();
    const probeProject: ProjectV2 = {
      schemaVersion: 2,
      site: {
        name: recipe.name['zh-CN'],
        author: 'Light Studio',
        sourceLocale: 'zh-CN',
        locales: ['zh-CN', 'zh-TW', 'en', 'ja'],
        styleFamily: null,
        favicon: null,
        footer: {},
        basePath: '',
      },
      settings: { params: { enabled: true } },
      navigation: [],
      addresses: {
        'zh-CN': { [homeId]: 'index' },
        'zh-TW': { [homeId]: 'index' },
        en: { [homeId]: 'index' },
        ja: { [homeId]: 'index' },
      },
    };
    const probeHome: PageV2 = {
      id: homeId,
      kind: 'home',
      parentId: null,
      title: '首页',
      intro: { 'zh-CN': '', 'zh-TW': '', en: '', ja: '' },
      inNavigation: false,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'neutral', footer: 'neutral' },
      },
    };

    const skeleton = assembleSiteTemplateSkeleton(recipe.id, probeProject, probeHome, nextId);
    if (skeleton === null || skeleton.project.site.styleFamily === null) {
      continue;
    }

    templates.push({
      id: recipe.id,
      category: recipe.category,
      name: recipe.name,
      description: recipe.description,
      styleFamilyId: skeleton.project.site.styleFamily.id,
      defaultTheme: skeleton.project.site.theme ?? {},
      pageCount: skeleton.pages.length,
      pages: skeleton.pages.map((page) => ({
        kind: page.kind,
        title: page.title,
        blockIds: page.layout.blocks.map((block) => block.blockId),
      })),
    });
  }

  cachedCatalog = { templates };
  return cachedCatalog;
}
