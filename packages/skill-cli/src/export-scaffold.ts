import { createHash } from 'node:crypto';
import { LOCALE_NATIVE_NAMES } from '@psb/i18n';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function nativeLocaleLabel(locale: string): string {
  if (Object.hasOwn(LOCALE_NATIVE_NAMES, locale)) {
    return LOCALE_NATIVE_NAMES[locale as keyof typeof LOCALE_NATIVE_NAMES];
  }
  return locale;
}

/** 生成零配置静态托管平台（Cloudflare Pages / Netlify）通用的 `_headers` 缓存策略文件（每条规则最多一个 `*`）。 */
export function buildCloudflareHeaders(layout: 'single-flat' | 'multi-locale'): string {
  const assetsPattern = layout === 'single-flat' ? '/assets/*' : '/:locale/assets/*';
  return (
    '/\n  Cache-Control: no-cache\n\n' +
    '/*.html\n  Cache-Control: no-cache\n\n' +
    '/*/\n  Cache-Control: no-cache\n\n' +
    `${assetsPattern}\n  Cache-Control: public, max-age=31536000, immutable\n`
  );
}

/** 生成多语言站点的根入口 `index.html`（含 0 秒元标签跳转与严格哈希 CSP 的画廊语言入口卡）。 */
export function buildMultiLocaleGatewayHtml(input: {
  readonly siteName: string;
  readonly defaultLocale: string;
  readonly locales: readonly string[];
  readonly palette?: string;
}): string {
  const isLight = input.palette === 'paper' || input.palette === 'pure';
  const bg = isLight ? '#f7f5f0' : '#0d0e11';
  const cardBg = isLight ? '#ffffff' : '#16181d';
  const ink = isLight ? '#1a1917' : '#f2efe9';
  const line = isLight ? '#dedad2' : '#2a2d36';
  const primaryBg = isLight ? '#1a1917' : '#f2efe9';
  const primaryInk = isLight ? '#f7f5f0' : '#0d0e11';

  const styleCss =
    `*{box-sizing:border-box}html,body{margin:0;min-height:100%}body{display:grid;place-items:center;padding:1.5rem;background:${bg};color:${ink};font-family:system-ui,-apple-system,sans-serif}` +
    `.psb-gw-card{width:min(100%,30rem);padding:2rem 1.75rem;border:1px solid ${line};border-radius:12px;background:${cardBg};display:grid;gap:1.5rem;text-align:center}` +
    `.psb-gw-card h1{margin:0;font-size:1.375rem;font-weight:600;letter-spacing:-.01em}` +
    `.psb-gw-links{display:flex;flex-wrap:wrap;justify-content:center;gap:.625rem}` +
    `.psb-gw-link{display:inline-flex;align-items:center;justify-content:center;min-height:2.5rem;padding:.5rem 1rem;border:1px solid ${line};border-radius:8px;color:inherit;text-decoration:none;font-size:.9375rem;font-weight:500;transition:border-color .15s ease,background-color .15s ease}` +
    `.psb-gw-link:hover{border-color:${ink}}` +
    `.psb-gw-link.is-primary{background:${primaryBg};color:${primaryInk};border-color:${primaryBg}}` +
    `.psb-gw-link:focus-visible{outline:2px solid ${ink};outline-offset:2px}`;

  const styleHash = createHash('sha256').update(styleCss, 'utf8').digest('base64');
  const csp =
    `default-src 'none'; style-src-elem 'sha256-${styleHash}'; ` +
    "base-uri 'none'; form-action 'none'; object-src 'none'";

  const linksHtml = input.locales
    .map((loc) => {
      const isPrimary = loc === input.defaultLocale;
      const escapedLoc = escapeHtml(loc);
      const encodedLoc = escapeHtml(encodeURIComponent(loc));
      const label = escapeHtml(nativeLocaleLabel(loc));
      return (
        `<a class="psb-gw-link${isPrimary ? ' is-primary' : ''}" ` +
        `href="./${encodedLoc}/index.html" hreflang="${escapedLoc}" lang="${escapedLoc}">${label}</a>`
      );
    })
    .join('');

  const escapedDefault = escapeHtml(input.defaultLocale);
  const encodedDefault = escapeHtml(encodeURIComponent(input.defaultLocale));
  const escapedTitle = escapeHtml(input.siteName);

  return (
    `<!doctype html>\n<html lang="${escapedDefault}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">` +
    `<meta http-equiv="refresh" content="0; url=./${encodedDefault}/index.html">` +
    `<title>${escapedTitle}</title><style>${styleCss}</style></head>` +
    `<body data-psb-light="${isLight ? 'true' : 'false'}"><main class="psb-gw-card">` +
    `<h1>${escapedTitle}</h1><nav class="psb-gw-links" aria-label="Language">${linksHtml}</nav>` +
    '</main></body></html>\n'
  );
}
