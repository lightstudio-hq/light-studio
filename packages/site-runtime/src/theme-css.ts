import type { SiteTheme } from '@psb/core-schema';
import { buildThemeTokensCss, type FamilyManifest } from '@psb/templates';

export const SITE_SURFACE_SEAM_CSS = `
[data-psb-root],[data-psb-root] *,[data-psb-root] *::before,[data-psb-root] *::after{box-sizing:border-box;}
picture[data-psb-picture]{display:contents;}
img[data-psb-ambient]{background-repeat:no-repeat;background-size:100% 100%;transition:opacity 180ms ease;}
section[data-tone='base']{background:var(--psb-bg);color:var(--psb-ink);}
section[data-tone='alt']{background:var(--psb-bg-alt);color:var(--psb-ink);}
section[data-tone='darkroom']{background:#0b0c0e;color:#f0eee6;}
section[data-tone='paper']{background:#F7F5F0;color:#1E1D1B;}
section[data-spacing='compact']{padding-block:28px;}
section[data-spacing='standard']{padding-block:52px;}
section[data-spacing='generous']{padding-block:88px;}
section[data-width='standard']>*:not(.psb-block-hitarea){max-width:1080px;margin-inline:auto;}
section[data-width='wide']>*:not(.psb-block-hitarea){max-width:1360px;margin-inline:auto;}
section[data-width='full']>*:not(.psb-block-hitarea){max-width:100%;}
section[data-seam='whitespace']{margin-bottom:40px;}
section[data-seam='hairline']{border-bottom:1px solid var(--psb-line);}
section[data-seam='tone-shift']{background:var(--psb-bg-alt);}
section[data-seam='soft-arc']::after{content:'';display:block;height:36px;background:var(--psb-bg-alt);border-radius:50% 50% 0 0 / 100% 100% 0 0;pointer-events:none;}
section[data-seam='slant-cut']::after{content:'';display:block;height:28px;background:var(--psb-bg-alt);clip-path:polygon(0 100%,100% 0,100% 100%);pointer-events:none;}
section[data-seam='paper-mist']::after{content:'';display:block;height:44px;background:linear-gradient(180deg,transparent,var(--psb-bg-alt));pointer-events:none;}
@media(max-width:640px){
  section[data-seam='soft-arc']::after{height:18px;}
  section[data-seam='slant-cut']::after{height:14px;}
}
section[data-click-action='link']{position:relative;}
section[data-scroll-transition]:not([data-scroll-transition='none']){will-change:clip-path,transform,opacity;}
section[data-transition-state='docking']{position:sticky;bottom:0;z-index:1;}
section[data-transition-state='entering']{position:relative;z-index:2;}
section[data-transition-state='settled']{will-change:auto;clip-path:none !important;transform:none !important;opacity:1 !important;filter:none !important;}
section[data-transition-state='settled']:not([data-click-action='link']){position:static !important;}
@media(prefers-reduced-motion:reduce){
  img[data-psb-ambient]{transition:none !important;}
  section[data-scroll-transition]{clip-path:none !important;transform:none !important;opacity:1 !important;filter:none !important;transition-delay:0ms !important;animation-delay:0ms !important;}
  section[data-scroll-transition]:not([data-click-action='link']){position:static !important;}
}
`.trim();

export function buildSiteThemeStylesheet(
  theme?: SiteTheme,
  familyTokens?: FamilyManifest['tokens'],
): string {
  return `${buildThemeTokensCss(theme, familyTokens)}\n${SITE_SURFACE_SEAM_CSS}`;
}
