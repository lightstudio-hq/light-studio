/**
 * 成品 HTML 的站内引用扫描（ADR-0090）。
 *
 * 输入只有 HTML 字符串、页面自己的产物路径、站点 `basePath` 与 dist 全量文件路径集合；
 * 不读盘、不写盘、不依赖第三方 HTML 解析器。判定口径对齐 build-output.md §8：
 * 默认相对路径（含目录首页）、可选 basePath 绝对前缀、外链原样输出。
 *
 * 只认实际会生效的引用：`a[href]`、`link[href]`、`img[src|srcset]`、
 * `picture > source[src|srcset]`、`video[poster]`。`picture` 之外的 `source` 不算。
 */

import { isSafeExternalUrl } from '@psb/core-schema';

export interface ReferenceFinding {
  /** `broken-local-link` 站内链接目标不存在；`missing-local-image` 本地图片引用不存在；
   *  `absolute-link-without-basepath` 产物里出现未按 basePath 约定的绝对路径；
   *  `unsafe-external-url` 外部链接使用了不被允许的协议或注入字符。 */
  readonly kind:
    | 'broken-local-link'
    | 'missing-local-image'
    | 'absolute-link-without-basepath'
    | 'unsafe-external-url';
  /** 发现该引用的页面，相对语言目录的 POSIX 路径（如 `about/index.html`）。 */
  readonly from: string;
  /** 属性里写出的原始目标，原样回报，方便站长在页面里找到它。 */
  readonly target: string;
  readonly detail?: string;
}

export interface ReferenceScanOptions {
  readonly locale: string;
  /** 页面相对语言目录的路径，来自 manifest 的 `pages[].path`。 */
  readonly pagePath: string;
  readonly basePath: string;
  /** 多语言布局下带 `basePath` 的链接必须包含语言目录前缀。 */
  readonly multiLocale?: boolean;
  /** dist 内全部文件的 POSIX 相对路径（含语言目录前缀）。 */
  readonly files: ReadonlySet<string>;
}

export interface ReferenceScanResult {
  readonly findings: readonly ReferenceFinding[];
  readonly checked: number;
  readonly skipped: {
    readonly external: number;
    readonly anchor: number;
    readonly special: number;
  };
}

const TAG_RE = /<\/?picture\b[^>]*>|<(?:a|link|img|source|video)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
const ATTR_RE = /\b(href|src|srcset|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;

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

function classify(raw: string): 'anchor' | 'special' | 'external' | 'unsafe' | 'local' {
  if (raw.startsWith('#')) return 'anchor';
  const stripped = stripControlAndWhitespace(raw);
  if (stripped.startsWith('//')) {
    return stripped.length !== raw.length ? 'unsafe' : 'external';
  }
  if (SCHEME_RE.test(stripped)) {
    if (!isSafeExternalUrl(raw)) return 'unsafe';
    return /^(?:mailto|tel):/iu.test(stripped) ? 'special' : 'external';
  }
  return 'local';
}

function normalizePosix(input: string): string {
  const parts = input.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0 && stack.at(-1) !== '..') stack.pop();
      else stack.push('..');
      continue;
    }
    stack.push(part);
  }
  return stack.join('/');
}

function directoryIndex(path: string): string {
  if (path === '') return 'index.html';
  if (path.endsWith('/')) return path + 'index.html';
  const last = path.slice(path.lastIndexOf('/') + 1);
  return last.includes('.') ? path : path + '/index.html';
}

function candidateUrls(attribute: string, raw: string): readonly string[] {
  if (attribute !== 'srcset') return [raw];
  const urls: string[] = [];
  for (const match of raw.matchAll(/([^\s,]+)(?:\s+(?:\d+[wx]|\d+(?:\.\d+)?x))?/gu)) {
    const url = match[1];
    if (url !== undefined && url !== '') urls.push(url);
  }
  return urls;
}

/**
 * 扫描一份 HTML。返回值只描述「发现的问题」，页面清单与产物清单由调用方另行报告，
 * 这样即使零 finding 也能说清检查了哪几页。
 */
export function scanHtmlReferences(
  html: string,
  options: ReferenceScanOptions,
): ReferenceScanResult {
  const findings: ReferenceFinding[] = [];
  const skipped = { external: 0, anchor: 0, special: 0 };
  let checked = 0;
  let pictureDepth = 0;
  const pageDir = options.pagePath.includes('/')
    ? options.pagePath.slice(0, options.pagePath.lastIndexOf('/'))
    : '';
  const baseFromDist = `${options.locale}/${pageDir}`;

  for (const tagMatch of html.matchAll(TAG_RE)) {
    const tag = tagMatch[0];
    if (/^<\/picture/i.test(tag)) {
      pictureDepth = Math.max(0, pictureDepth - 1);
      continue;
    }
    if (/^<picture\b/i.test(tag)) {
      pictureDepth += 1;
      continue;
    }
    const isSource = /^<source\b/i.test(tag);
    if (isSource && pictureDepth === 0) continue;

    for (const attributeMatch of tag.matchAll(ATTR_RE)) {
      const attribute = attributeMatch[1]?.toLowerCase() ?? '';
      const raw = attributeMatch[2] ?? attributeMatch[3] ?? attributeMatch[4] ?? '';
      const image =
        (attribute === 'src' || attribute === 'srcset' || attribute === 'poster') &&
        /^<(?:img|source|video)\b/i.test(tag);
      for (const url of candidateUrls(attribute, raw)) {
        const kind = classify(url);
        if (kind === 'anchor') {
          skipped.anchor += 1;
          continue;
        }
        if (kind === 'special') {
          skipped.special += 1;
          continue;
        }
        if (kind === 'external') {
          skipped.external += 1;
          continue;
        }
        if (kind === 'unsafe') {
          findings.push({
            kind: 'unsafe-external-url',
            from: options.pagePath,
            target: url,
            detail: '仅允许 https://、http://、mailto:、tel: 外部链接',
          });
          continue;
        }
        checked += 1;
        // 去掉查询串与片段后才是文件路径。
        const clean = url.split(/[?#]/u, 1)[0] ?? '';
        if (clean === '') continue;
        let relative: string;
        try {
          relative = decodeURIComponent(clean);
        } catch {
          findings.push({
            kind: image ? 'missing-local-image' : 'broken-local-link',
            from: options.pagePath,
            target: url,
            detail: '非法的百分号编码',
          });
          continue;
        }
        const trimmedBase = options.basePath.replace(/\/+$/u, '');
        if (
          trimmedBase !== '' &&
          (relative === trimmedBase || relative.startsWith(trimmedBase + '/'))
        ) {
          relative = relative === trimmedBase ? '' : relative.slice(trimmedBase.length + 1);
          const resolvedLocal = normalizePosix(`${options.locale}/${relative}`);
          const resolvedCross = normalizePosix(relative);
          const targetLocal = directoryIndex(resolvedLocal);
          const targetCross = directoryIndex(resolvedCross);
          const exists = options.multiLocale
            ? options.files.has(targetCross)
            : options.files.has(targetLocal) || options.files.has(targetCross);
          if (!exists)
            findings.push({
              kind: image ? 'missing-local-image' : 'broken-local-link',
              from: options.pagePath,
              target: url,
              ...(options.multiLocale
                ? targetCross === resolvedCross
                  ? {}
                  : { detail: '目录首页 → ' + targetCross }
                : targetLocal === resolvedLocal
                  ? {}
                  : { detail: '目录首页 → ' + targetLocal }),
            });
          continue;
        }
        if (relative.startsWith('/')) {
          findings.push({
            kind: 'absolute-link-without-basepath',
            from: options.pagePath,
            target: url,
            detail: '产物默认使用相对路径；如按子路径部署请设置 site.basePath',
          });
          continue;
        }
        const resolved = normalizePosix(`${baseFromDist}/${relative}`);
        const target = directoryIndex(resolved);
        if (!options.files.has(target))
          findings.push({
            kind: image ? 'missing-local-image' : 'broken-local-link',
            from: options.pagePath,
            target: url,
            ...(target === resolved ? {} : { detail: '目录首页 → ' + target }),
          });
      }
    }
  }
  return { findings, checked, skipped };
}
