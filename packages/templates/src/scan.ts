/**
 * CSS 静态扫描（docs/specs/template-contract.md §7.1、§7.2、§7.3）。
 *
 * 用 `postcss.parse` 只解析、不装插件（ADR-0013 / D-062）：正则扫 CSS 会把注释里的
 * `color:#fff` 当成真声明，也会漏掉 `!important` 与声明值的边界；postcss 一次解析就能拿到
 * `decl.important`、`decl.source.start.line` 与 at-rule 参数。**不生成 CSS**，所以单元层
 * 不会变成编译测试。
 *
 * 本文件只报告「发现了什么」，判决留给调用方：`loadTemplate` 把发现翻译成 §11 的
 * 第 11～14 条诊断，CHK-10 用它复算。这样同一份实现只写一次，两处口径不会分叉。
 */
import { BREAKPOINTS } from '@psb/ui-tokens';
import { parse } from 'postcss';
import type { AtRule, Declaration, Root } from 'postcss';

import { diagnostic } from './diagnostics.js';
import type {
  BreakpointFinding,
  Result,
  StyleFinding,
  StyleFindings,
  TemplateBundle,
} from './types.js';

/**
 * TC-08 的布局属性：`!important` 标在这几个属性上会压过运行时注入的布局规则。
 *
 * 只列契约点名的 position/display/width/height；把 top/left 之类也塞进来会让模板正常的
 * 视觉微调（`top: 2px`）被误报。
 */
const LAYOUT_PROPERTIES: ReadonlySet<string> = new Set(['position', 'display', 'width', 'height']);

/** TC-03 的滤镜与混合模式属性（含 webkit 前缀写法）。 */
const PHOTO_FILTER_PROPERTIES: ReadonlySet<string> = new Set([
  'filter',
  '-webkit-filter',
  'backdrop-filter',
  '-webkit-backdrop-filter',
  'mix-blend-mode',
  'background-blend-mode',
]);

/**
 * §7.1 要求字号与间距走令牌；这几个属性上出现裸 px 说明模板绕过了令牌。
 *
 * 不包含 width/height/padding 之外的几何属性：媒体查询与图片尺寸允许用 px，混在一起
 * 报会让人直接关掉这条检查。
 */
const BARE_PIXEL_PROPERTIES: ReadonlySet<string> = new Set([
  'font-size',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'gap',
  'row-gap',
  'column-gap',
]);

/** 写死颜色时值得报的属性；只在颜色属性上查颜色关键字，避免 `font-family: Tan` 之类误报。 */
const COLOR_PROPERTIES: ReadonlySet<string> = new Set([
  'background',
  'background-color',
  'color',
  'border',
  'border-color',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline',
  'outline-color',
  'box-shadow',
  'text-shadow',
  'text-decoration',
  'text-decoration-color',
  'fill',
  'stroke',
  'caret-color',
  'column-rule',
  'column-rule-color',
  'accent-color',
]);

/**
 * 颜色关键字子集（TC-01 的第三类写法）。
 *
 * 不搬 148 条完整 CSS 颜色表：模板样式里出现的是常用色，而这张表只做 lint 提示（warning），
 * 漏报的代价是一条警告没出来，多报的代价是模板作者要逐个查文档。
 */
const COLOR_KEYWORDS: ReadonlySet<string> = new Set([
  'aliceblue',
  'aqua',
  'beige',
  'black',
  'blue',
  'brown',
  'coral',
  'crimson',
  'cyan',
  'darkgray',
  'darkgrey',
  'darkgreen',
  'fuchsia',
  'gold',
  'gray',
  'green',
  'grey',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lightgray',
  'lightgrey',
  'lime',
  'magenta',
  'maroon',
  'navy',
  'olive',
  'orange',
  'orchid',
  'pink',
  'plum',
  'purple',
  'red',
  'salmon',
  'sandybrown',
  'seagreen',
  'sienna',
  'silver',
  'skyblue',
  'slategray',
  'slategrey',
  'tan',
  'teal',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
]);

/** 断点白名单（§7.2，与 ui-tokens 的 BREAKPOINTS 同源）。 */
const BREAKPOINTS_SET: ReadonlySet<number> = new Set<number>(BREAKPOINTS);

/** 一条形如 `480px` 的尺寸；单位缺省时按 px 处理。 */
const DIMENSION_PATTERN = /(\d+(?:\.\d+)?)([a-z%]*)/gi;

/** 内层扫描结果：发现 + 越界断点（后者要由调用方决定是否短路）。 */
export interface StyleScan {
  /** 全部发现（含越界断点本身，`breakpoints` 里保留原始数值）。 */
  readonly findings: StyleFindings;
  /** 不在白名单里的断点，按出现顺序。 */
  readonly unknownBreakpoints: readonly BreakpointFinding[];
  /** 解析失败的样式文件相对路径（不另造诊断码，供调用方按需检查）。 */
  readonly parseErrors: readonly string[];
}

/**
 * 扫描模板束里的所有样式源。
 *
 * 单文件解析失败（语法错误）不在这里报：那时模板本身已经跑不起来，属于构建期问题，
 * 由 compose 侧的 CSS 处理链负责。这里只关心「能解析的 CSS 违反了哪些静态规则」。
 */
export function scanStyleSource(bundle: TemplateBundle): StyleScan {
  const importantOverrides: StyleFinding[] = [];
  const colorLiterals: StyleFinding[] = [];
  const photoFilters: StyleFinding[] = [];
  const barePixels: StyleFinding[] = [];
  const breakpoints: BreakpointFinding[] = [];
  const unknownBreakpoints: BreakpointFinding[] = [];
  const parseErrors: string[] = [];

  for (const style of bundle.styles) {
    const path = style.path;
    let root: Root;
    try {
      root = parse(style.text, { from: path });
    } catch {
      parseErrors.push(path);
      continue;
    }

    root.walkDecls((decl: Declaration) => {
      const line = decl.source?.start?.line ?? 0;
      const property = decl.prop.toLowerCase();
      const selector = selectorOf(decl);

      if (decl.important && LAYOUT_PROPERTIES.has(property)) {
        importantOverrides.push({ path, line, selector, property: decl.prop, value: decl.value });
      }

      if (PHOTO_FILTER_PROPERTIES.has(property)) {
        photoFilters.push({ path, line, selector, property: decl.prop, value: decl.value });
      }

      if (BARE_PIXEL_PROPERTIES.has(property) && /\d(?:\.\d+)?px/i.test(decl.value)) {
        barePixels.push({ path, line, selector, property: decl.prop, value: decl.value });
      }

      const literal = findColorLiteral(property, decl.value);
      if (literal !== null) {
        colorLiterals.push({
          path,
          line,
          selector,
          property: decl.prop,
          value: decl.value,
          literal,
        });
      }
    });

    root.walkAtRules('media', (atRule: AtRule) => {
      const line = atRule.source?.start?.line ?? 0;
      for (const dimension of extractBreakpoints(atRule.params)) {
        const finding = { path, line, breakpoint: dimension.value };
        breakpoints.push(finding);
        if (!isAllowedBreakpoint(dimension)) {
          unknownBreakpoints.push(finding);
        }
      }
    });
  }

  return {
    findings: { importantOverrides, colorLiterals, photoFilters, barePixels, breakpoints },
    unknownBreakpoints,
    parseErrors,
  };
}

/**
 * 扫描样式并在断点越界时给出失败结果（§5.5 `scanStyles`）。
 *
 * 只有断点越界会让它 `ok: false`：另四类发现是 warning，调用方需要拿到完整清单去做提示，
 * 不能因为一条颜色字面量就把整个模板判死。
 */
export function scanStyles(bundle: TemplateBundle): Result<StyleFindings> {
  const { findings, unknownBreakpoints } = scanStyleSource(bundle);
  if (unknownBreakpoints.length === 0) {
    return { ok: true, value: findings };
  }

  const templateId = bundle.manifest.templateId;
  const diagnostics = unknownBreakpoints.map((finding) =>
    diagnostic({
      code: 'template.breakpoint_unknown',
      severity: 'error',
      params: { templateId, path: finding.path, breakpoint: finding.breakpoint },
      target: { kind: 'artifact', id: finding.path },
      evidence: { path: finding.path, range: [finding.line, finding.line] },
    }),
  );
  return { ok: false, diagnostics };
}

/** 声明所属的选择器；顶层的声明没有选择器，给空串。 */
function selectorOf(decl: Declaration): string {
  const parent = decl.parent;
  if (parent === undefined || parent.type !== 'rule') {
    return '';
  }
  return parent.selector;
}

/** 从一条声明里找出第一个写死的颜色；没有则返回 `null`。 */
function findColorLiteral(property: string, rawValue: string): string | null {
  const value = stripStrings(stripUrls(rawValue));

  const hex = /#[0-9a-f]{3,8}\b/i.exec(value);
  if (hex !== null) {
    return hex[0];
  }

  const functional = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(/i.exec(value);
  if (functional !== null) {
    return functional[0];
  }

  if (!COLOR_PROPERTIES.has(property)) {
    return null;
  }
  for (const word of stripTokenReferences(value).match(/[a-z]+/gi) ?? []) {
    if (COLOR_KEYWORDS.has(word.toLowerCase())) {
      return word;
    }
  }
  return null;
}

/**
 * 去掉令牌引用再查关键字。
 *
 * `color: var(--gold)` 是**唯一正确**的写法（§7.1 要求走令牌），而 `--gold` 里的 `gold`
 * 与 CSS 颜色关键字同名：不先剥掉令牌名，正确写法反而会被 TC-01 报成写死颜色。
 */
function stripTokenReferences(value: string): string {
  return value.replace(/--[A-Za-z0-9_-]+/g, '');
}

/** 去掉 `url(...)`：`url(#fade)` 里的 `#fade` 不是颜色，是片段标识符。 */
function stripUrls(value: string): string {
  return value.replace(/url\([^)]*\)/gi, '');
}

/** 去掉字符串字面量：`content: "red"` 里的 red 不是颜色。 */
function stripStrings(value: string): string {
  return value.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
}

/**
 * 从一个 `@media` 的参数里取断点数值。
 *
 * 只看 width/height 相关的 feature（含 `min-`/`max-` 前缀与 `(width >= 900px)` 区间语法）：
 * `(min-resolution: 2dppx)` 里的 2 不是断点，混进来会天天误报。
 */
function extractBreakpoints(params: string): { value: number; unit: string }[] {
  const found: { value: number; unit: string }[] = [];
  for (const query of params.split(',')) {
    for (const part of query.split(/\band\b/i)) {
      const feature = part.trim().replace(/^\(/, '').replace(/\)$/, '').trim();
      if (!/(?:^|[\s(<-])(?:min-|max-)?(?:width|height)\b/i.test(feature)) {
        continue;
      }
      for (const match of feature.matchAll(DIMENSION_PATTERN)) {
        const value = Number(match[1]);
        if (Number.isFinite(value)) {
          found.push({ value, unit: (match[2] ?? '').toLowerCase() });
        }
      }
    }
  }
  return found;
}

/** 断点是否合法：单位必须是 px（或缺省），且数值在白名单内。 */
function isAllowedBreakpoint(dimension: { value: number; unit: string }): boolean {
  const unitIsPixels = dimension.unit === '' || dimension.unit === 'px';
  return unitIsPixels && BREAKPOINTS_SET.has(dimension.value);
}
