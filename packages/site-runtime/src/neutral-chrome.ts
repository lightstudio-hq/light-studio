import type { BlockPageView } from '@psb/compose';
import { isSafeExternalUrl, pageArtifactPath } from '@psb/core-schema';
import { LOCALE_NATIVE_NAMES } from '@psb/i18n';
import { escapeBlockText } from '@psb/templates/block-render';
import { resolveHref } from './href.js';
import { neutralMessage } from './neutral-state.js';

export const NEUTRAL_CHROME_CSS =
  'html,body{overflow-x:clip}picture[data-psb-picture]{display:contents}body{margin:0;background:var(--psb-bg,#fff);color:var(--psb-ink,#171717);font-family:var(--psb-font-body,system-ui,sans-serif)}body>.psb-neutral-header{position:sticky;top:0;z-index:40;box-sizing:border-box;width:100%;max-width:100%;min-height:3.75rem;display:flex;align-items:center;justify-content:space-between;gap:.65rem 1.5rem;flex-wrap:wrap;padding:.75rem clamp(1.25rem,4.5vw,4.5rem);background:color-mix(in srgb,var(--psb-bg,#fff) 86%,transparent);backdrop-filter:blur(14px) saturate(120%);-webkit-backdrop-filter:blur(14px) saturate(120%);border-bottom:1px solid var(--psb-line,#ddd)}body>.psb-neutral-footer{box-sizing:border-box;width:100%;max-width:100%;display:flex;align-items:center;justify-content:space-between;gap:.75rem 1.5rem;flex-wrap:wrap;padding:2rem clamp(1.25rem,4.5vw,4.5rem);border-top:1px solid var(--psb-line,#ddd);background:var(--psb-bg-alt,var(--psb-bg,#fff));color:var(--psb-muted,color-mix(in srgb,var(--psb-ink,#171717) 68%,transparent));font-size:.8125rem;letter-spacing:.04em}body>.psb-neutral-footer:empty{display:none}body>.psb-neutral-header a,body>.psb-neutral-footer a{color:inherit;text-decoration:none}.psb-neutral-state a{color:inherit;text-decoration:underline;text-underline-offset:.2em}body>.psb-neutral-header .psb-brand{display:inline-flex;align-items:center;gap:.55rem;color:var(--psb-ink,#171717);font-family:var(--psb-font-display,var(--psb-font-body,system-ui,sans-serif));font-size:1.05rem;font-weight:500;letter-spacing:.03em;white-space:nowrap;flex-shrink:0}.psb-brand-mark{display:inline-block;width:.42rem;height:.42rem;border-radius:999px;background:var(--psb-accent,var(--psb-ink,#171717));flex-shrink:0}body>.psb-neutral-header .psb-header-end{display:flex;align-items:center;gap:.65rem 1.5rem;flex-wrap:wrap;min-width:0;margin-inline-start:auto}body>.psb-neutral-header nav{display:flex;align-items:center;gap:.35rem 1.35rem;flex-wrap:wrap;min-width:0}body>.psb-neutral-header .psb-nav-link{position:relative;display:inline-flex;align-items:center;min-height:2.25rem;padding:.2rem .1rem;font-size:.875rem;letter-spacing:.08em;color:var(--psb-muted,color-mix(in srgb,var(--psb-ink,#171717) 72%,transparent));transition:color .18s ease}body>.psb-neutral-header .psb-nav-link::after{content:"";position:absolute;inset-inline:0;inset-block-end:.15rem;height:1.5px;background:var(--psb-accent,var(--psb-ink,#171717));transform:scaleX(0);transform-origin:left center;transition:transform .24s cubic-bezier(.22,1,.36,1)}body>.psb-neutral-header .psb-nav-link:hover,body>.psb-neutral-header .psb-nav-link:focus-visible,body>.psb-neutral-header .psb-nav-link.is-active,body>.psb-neutral-header .psb-nav-link[aria-current="page"]{color:var(--psb-ink,#171717)}body>.psb-neutral-header .psb-nav-link:hover::after,body>.psb-neutral-header .psb-nav-link:focus-visible::after,body>.psb-neutral-header .psb-nav-link.is-active::after,body>.psb-neutral-header .psb-nav-link[aria-current="page"]::after{transform:scaleX(1)}body>.psb-neutral-header .psb-brand:focus-visible,body>.psb-neutral-header .psb-nav-link:focus-visible{outline:2px solid var(--psb-accent,var(--psb-ink,#171717));outline-offset:3px;border-radius:2px}body>.psb-neutral-footer p{margin:0}body>.psb-neutral-footer .psb-footer-main{display:flex;align-items:center;gap:.5rem 1.25rem;flex-wrap:wrap;min-width:0;max-width:100%}body>.psb-neutral-footer .psb-footer-links{display:flex;align-items:center;gap:.4rem 1.1rem;flex-wrap:wrap;list-style:none;margin:0;padding:0;min-width:0;max-width:100%}body>.psb-neutral-footer .psb-footer-links>li{min-width:0;max-width:100%}body>.psb-neutral-footer .psb-footer-link{display:inline-flex;align-items:center;gap:.35rem;line-height:1.4;min-width:0;max-width:100%;overflow-wrap:anywhere;text-underline-offset:.22em;transition:color .16s ease}body>.psb-neutral-footer .psb-footer-link>span{min-width:0}body>.psb-neutral-footer .psb-footer-link:hover,body>.psb-neutral-footer .psb-footer-link:focus-visible{color:var(--psb-ink,#171717);text-decoration:underline}body>.psb-neutral-footer .psb-footer-link:focus-visible{outline:2px solid var(--psb-accent,var(--psb-ink,#171717));outline-offset:3px;border-radius:2px}body>.psb-neutral-footer .psb-footer-badge{width:.9rem;height:.9rem;flex-shrink:0;display:inline-block}.psb-locale-menu{position:relative;flex-shrink:0;margin-inline-start:auto}.psb-locale-trigger{display:inline-flex;align-items:center;gap:.375rem;padding:.375rem .625rem;min-height:2rem;border:1px solid var(--psb-line,#ddd);border-radius:.375rem;background:var(--psb-surface,var(--psb-bg-alt,var(--psb-bg,#fff)));color:var(--psb-ink,#171717);font:inherit;font-size:.875rem;line-height:1.2;cursor:pointer;list-style:none;transition:border-color .15s ease,background-color .15s ease}.psb-locale-trigger::-webkit-details-marker{display:none}.psb-locale-trigger:hover,.psb-locale-menu[open]>.psb-locale-trigger{border-color:var(--psb-accent,var(--psb-ink,#171717))}.psb-locale-menu[open] .psb-locale-chevron{transform:rotate(180deg)}.psb-locale-popover{position:absolute;top:calc(100% + .375rem);inset-inline-end:0;inset-inline-start:auto;min-width:9.5rem;max-width:calc(100vw - 2rem);padding:.25rem;border:1px solid var(--psb-line,#ddd);border-radius:.5rem;background:var(--psb-surface,var(--psb-bg-alt,var(--psb-bg,#fff)));color:var(--psb-ink,#171717);box-shadow:0 8px 24px rgba(0,0,0,.22);z-index:40;display:grid;gap:.125rem}.psb-locale-option{display:flex;align-items:center;justify-content:space-between;padding:.45rem .625rem;border-radius:.375rem;text-decoration:none;color:inherit;font-size:.875rem;line-height:1.3;white-space:nowrap}.psb-locale-option:hover{background:color-mix(in srgb,var(--psb-ink,#171717) 8%,transparent)}body>.psb-neutral-header .psb-locale-option.is-active,body>.psb-neutral-header .psb-locale-pill.is-active,body>.psb-neutral-footer .psb-locale-pill.is-active{background:var(--psb-ink,#171717);color:var(--psb-bg,#fff);border-color:var(--psb-ink,#171717);font-weight:600}.psb-locale-inline{display:inline-flex;align-items:center;gap:.375rem;flex-wrap:wrap;max-width:100%;margin-inline-start:auto}.psb-locale-pill{display:inline-flex;align-items:center;padding:.25rem .55rem;min-height:1.75rem;border:1px solid var(--psb-line,#ddd);border-radius:999px;text-decoration:none;color:inherit;font-size:.8125rem;line-height:1.2;background:var(--psb-surface,var(--psb-bg-alt,var(--psb-bg,#fff)));transition:border-color .15s ease,background-color .15s ease}.psb-locale-pill:hover{border-color:var(--psb-accent,var(--psb-ink,#171717))}.psb-locale-trigger:focus-visible,.psb-locale-option:focus-visible,.psb-locale-pill:focus-visible{outline:2px solid var(--psb-ink,#171717);outline-offset:2px}body>main{display:block;min-height:55dvh}body>main>.psb-page-heading,.psb-neutral-state,.psb-neutral-content{box-sizing:border-box;max-width:72rem;margin:auto;padding:clamp(1.5rem,5vw,4rem)}.psb-neutral-state{min-height:15rem;display:grid;align-content:center;gap:1rem}.psb-neutral-state h1,.psb-neutral-state h2,.psb-neutral-state p{margin:0}.psb-neutral-content img{display:block;max-width:100%;height:auto}.psb-neutral-content pre{white-space:pre-wrap;overflow-wrap:anywhere}.psb-skip{position:absolute;inset-inline-start:1rem;top:0;transform:translateY(-200%);background:#fff;color:#111;padding:1rem;z-index:9999}.psb-skip:focus{transform:none}.psb-enhancement-status{color:inherit;font:inherit;padding:1rem}@media(max-width:640px){body>.psb-neutral-header{padding:.65rem 1rem;gap:.5rem 1rem}body>.psb-neutral-header .psb-brand{font-size:.95rem}body>.psb-neutral-header .psb-header-end{margin-inline-start:0;inline-size:100%;justify-content:space-between;gap:.45rem .85rem}body>.psb-neutral-header nav{gap:.25rem .9rem}body>.psb-neutral-footer{padding:1.5rem 1rem}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:0.01ms!important;animation-duration:0.01ms!important;animation-delay:0ms!important}[data-block-instance]{scroll-behavior:auto}}';

export const LOCALE_SWITCHER_SCRIPT_SOURCE = String.raw`export function initLocaleSwitcher(doc = typeof document !== 'undefined' ? document : undefined) {
  if (!doc) return () => {};
  const win = doc.defaultView || (typeof window !== 'undefined' ? window : undefined);
  const menus = Array.from(doc.querySelectorAll('details.psb-locale-menu'));
  if (menus.length === 0) return () => {};

  const onDocClick = (event) => {
    const target = event.target;
    for (const menu of menus) {
      if (!menu.open) continue;
      if (target && typeof menu.contains === 'function' && menu.contains(target)) continue;
      menu.open = false;
    }
  };

  const onKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      const summary = menu.querySelector('summary');
      if (summary && typeof summary.focus === 'function') {
        summary.focus();
      }
    }
  };

  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onKeyDown);

  const cleanup = () => {
    doc.removeEventListener('click', onDocClick);
    doc.removeEventListener('keydown', onKeyDown);
  };
  const onPageHide = (event) => {
    if (event && event.persisted) {
      for (const menu of menus) {
        if (menu.open) menu.open = false;
      }
      return;
    }
    cleanup();
  };
  if (win && win.addEventListener) {
    win.addEventListener('pagehide', onPageHide);
  }
  return () => {
    if (win && win.removeEventListener) {
      win.removeEventListener('pagehide', onPageHide);
    }
    cleanup();
  };
}

if (typeof document !== 'undefined') {
  initLocaleSwitcher(document);
}
`;

const LOCALE_SHORT_CODES: Readonly<Record<string, string>> = {
  'zh-CN': '简',
  'zh-TW': '繁',
  en: 'EN',
  ja: '日本語',
};

const GLOBE_SVG =
  '<svg class="psb-locale-icon" aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 256 256" fill="currentColor"><path d="M247.15,212.42l-56-112a8,8,0,0,0-14.31,0l-21.71,43.43A88,88,0,0,1,108,126.93,103.65,103.65,0,0,0,135.69,64H160a8,8,0,0,0,0-16H104V32a8,8,0,0,0-16,0V48H32a8,8,0,0,0,0,16h87.63A87.76,87.76,0,0,1,96,116.35a87.74,87.74,0,0,1-19-31,8,8,0,1,0-15.08,5.34A103.63,103.63,0,0,0,84,127a87.55,87.55,0,0,1-52,17,8,8,0,0,0,0,16,103.46,103.46,0,0,0,64-22.08,104.18,104.18,0,0,0,51.44,21.31l-26.6,53.19a8,8,0,0,0,14.31,7.16L148.94,192h70.11l13.79,27.58A8,8,0,0,0,240,224a8,8,0,0,0,7.15-11.58ZM156.94,176,184,121.89,211.05,176Z"></path></svg>';

const CHEVRON_SVG =
  '<svg class="psb-locale-chevron" aria-hidden="true" focusable="false" width="12" height="12" viewBox="0 0 256 256" fill="currentColor"><path d="M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z"></path></svg>';

const POLICE_BADGE_SVG =
  '<svg class="psb-footer-badge" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5 4.5 5.6v5.9c0 5.1 3.2 9.4 7.5 10.9 4.3-1.5 7.5-5.8 7.5-10.9V5.6L12 2.5Z"></path><path d="m12 7.8 1.25 2.55 2.8.4-2.02 1.97.48 2.78L12 14.2l-2.51 1.3.48-2.78-2.02-1.97 2.8-.4L12 7.8Z"></path></svg>';

function isHttpExternalUrl(url: string): boolean {
  return /^https?:\/\//iu.test(url);
}

function localeNativeName(locale: string): string {
  if (Object.hasOwn(LOCALE_NATIVE_NAMES, locale)) {
    return LOCALE_NATIVE_NAMES[locale as keyof typeof LOCALE_NATIVE_NAMES];
  }
  return locale;
}

function localeShortCode(locale: string): string {
  if (Object.hasOwn(LOCALE_SHORT_CODES, locale)) {
    return LOCALE_SHORT_CODES[locale]!;
  }
  return locale.toUpperCase();
}

function collectEffectiveLocales(page: BlockPageView): readonly string[] {
  const raw = page.locales ?? page.hreflang.map((entry) => entry.locale);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const loc of raw) {
    if (!seen.has(loc)) {
      seen.add(loc);
      result.push(loc);
    }
  }
  return result;
}

interface LocaleLinkItem {
  readonly locale: string;
  readonly href: string;
  readonly nativeName: string;
  readonly shortCode: string;
  readonly active: boolean;
}

function buildLocaleLinks(
  page: BlockPageView,
  locales: readonly string[],
): readonly LocaleLinkItem[] {
  return locales.map((loc) => {
    const targetAddress = page.hreflang.find((entry) => entry.locale === loc)?.address ?? 'index';
    const href = resolveHref({
      from: page.locale + '/' + page.path,
      to: loc + '/' + (targetAddress === 'index' ? 'index.html' : targetAddress + '/index.html'),
      basePath: page.hreflangBasePath ?? page.basePath,
    });
    return {
      locale: loc,
      href,
      nativeName: localeNativeName(loc),
      shortCode: localeShortCode(loc),
      active: loc === page.locale,
    };
  });
}

function renderLocaleLinkAttrs(item: LocaleLinkItem): string {
  const escaped = escapeBlockText;
  return (
    'href="' +
    escaped(item.href) +
    '" hreflang="' +
    escaped(item.locale) +
    '" lang="' +
    escaped(item.locale) +
    '"' +
    (item.active ? ' aria-current="page"' : '')
  );
}

function renderLocaleSwitcher(
  page: BlockPageView,
  locales: readonly string[],
  mode: 'header-dropdown' | 'header-inline' | 'footer',
): string {
  const escaped = escapeBlockText;
  const label = escaped(neutralMessage('ui.block.languageSwitcher', page.locale));
  const items = buildLocaleLinks(page, locales);
  if (mode === 'header-dropdown') {
    const currentCode = escaped(localeShortCode(page.locale));
    const optionsHtml = items
      .map(
        (item) =>
          '<a class="psb-locale-option' +
          (item.active ? ' is-active' : '') +
          '" ' +
          renderLocaleLinkAttrs(item) +
          '><span class="psb-locale-name">' +
          escaped(item.nativeName) +
          '</span></a>',
      )
      .join('');
    return (
      '<details class="psb-locale-menu" data-psb-locale-switcher="header-dropdown"><summary class="psb-locale-trigger" aria-label="' +
      label +
      '">' +
      GLOBE_SVG +
      '<span class="psb-locale-code">' +
      currentCode +
      '</span>' +
      CHEVRON_SVG +
      '</summary><div class="psb-locale-popover" role="navigation" aria-label="' +
      label +
      '">' +
      optionsHtml +
      '</div></details>'
    );
  }
  const containerClass =
    mode === 'footer' ? 'psb-locale-inline psb-locale-footer' : 'psb-locale-inline';
  const pillsHtml = items
    .map(
      (item) =>
        '<a class="psb-locale-pill' +
        (item.active ? ' is-active' : '') +
        '" ' +
        renderLocaleLinkAttrs(item) +
        ' title="' +
        escaped(item.nativeName) +
        '"><span class="psb-locale-code">' +
        escaped(mode === 'footer' ? item.nativeName : item.shortCode) +
        '</span></a>',
    )
    .join('');
  return (
    '<div class="' +
    containerClass +
    '" data-psb-locale-switcher="' +
    mode +
    '" role="navigation" aria-label="' +
    label +
    '">' +
    GLOBE_SVG +
    pillsHtml +
    '</div>'
  );
}

export function blockHref(page: BlockPageView, to: string): string {
  return resolveHref({ from: page.path, to, basePath: page.basePath });
}

export function renderNeutralChrome(
  page: BlockPageView,
  capabilities: readonly string[],
): { before: string; after: string; needsLocaleSwitcherScript: boolean } {
  const escaped = escapeBlockText;
  const effectiveLocales = collectEffectiveLocales(page);
  const mode = page.localeSwitcher ?? 'header-dropdown';
  const switcherEnabled = effectiveLocales.length > 1 && mode !== 'hidden';
  const navSuppressed = capabilities.includes('site-navigation');
  const footerSuppressed = capabilities.includes('site-footer');

  const headerSwitcher =
    switcherEnabled && !navSuppressed && (mode === 'header-dropdown' || mode === 'header-inline')
      ? renderLocaleSwitcher(page, effectiveLocales, mode)
      : '';
  const footerSwitcher =
    switcherEnabled && !footerSuppressed && mode === 'footer'
      ? renderLocaleSwitcher(page, effectiveLocales, 'footer')
      : '';

  const isHome = page.address === 'index';
  const footerText = page.footer.trim();
  const before =
    '<a class="psb-skip" href="#psb-main">' +
    escaped(neutralMessage('ui.block.skip', page.locale)) +
    '</a>' +
    (navSuppressed
      ? ''
      : '<header class="psb-neutral-header"><a class="psb-brand" href="' +
        escaped(blockHref(page, 'index.html')) +
        '"' +
        (isHome ? ' aria-current="page"' : '') +
        '><span class="psb-brand-mark" aria-hidden="true"></span><span class="psb-brand-name">' +
        escaped(page.siteName) +
        '</span></a><div class="psb-header-end"><nav class="psb-nav-links" aria-label="' +
        escaped(neutralMessage('ui.block.navigation', page.locale)) +
        '">' +
        page.navigation
          .map((item) => {
            const isActive = item.address === page.address;
            return (
              '<a class="psb-nav-link' +
              (isActive ? ' is-active' : '') +
              '" href="' +
              escaped(blockHref(page, pageArtifactPath(item.address))) +
              '"' +
              (isActive ? ' aria-current="page"' : '') +
              '>' +
              escaped(item.label) +
              '</a>'
            );
          })
          .join('') +
        '</nav>' +
        headerSwitcher +
        '</div></header>');
  const footerLinks = (page.footerLinks ?? []).filter(
    (item) => item.label.trim() !== '' && isSafeExternalUrl(item.url),
  );
  const footerLinksHtml =
    footerLinks.length === 0
      ? ''
      : '<ul class="psb-footer-links">' +
        footerLinks
          .map((item) => {
            const badge = item.icon === 'police-badge' ? POLICE_BADGE_SVG : '';
            const externalAttrs = isHttpExternalUrl(item.url)
              ? ' target="_blank" rel="noopener noreferrer"'
              : '';
            return (
              '<li><a class="psb-footer-link" href="' +
              escaped(item.url) +
              '"' +
              externalAttrs +
              '>' +
              badge +
              '<span>' +
              escaped(item.label) +
              '</span></a></li>'
            );
          })
          .join('') +
        '</ul>';
  const footerBody =
    footerLinksHtml === ''
      ? footerText === ''
        ? ''
        : '<p class="psb-footer-copy">' + escaped(page.footer) + '</p>'
      : '<div class="psb-footer-main">' +
        (footerText === '' ? '' : '<p class="psb-footer-copy">' + escaped(page.footer) + '</p>') +
        footerLinksHtml +
        '</div>';
  const after = footerSuppressed
    ? ''
    : '<footer class="psb-neutral-footer">' + footerBody + footerSwitcher + '</footer>';
  const needsLocaleSwitcherScript = switcherEnabled && !navSuppressed && mode === 'header-dropdown';
  return { before, after, needsLocaleSwitcherScript };
}
