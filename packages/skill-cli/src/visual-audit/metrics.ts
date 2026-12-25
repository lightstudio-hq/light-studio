/**
 * 视觉自审指标评估、PNG 像素统计、WCAG 对比度校验与缩略图视口规格（Wave 2 / Track 2A / ADR-0110 §4）。
 *
 * 严格纯内存运算：零磁盘写入、零外部网络依赖。
 */

import { inflateSync } from 'node:zlib';

import type {
  VisualCaptureBackend,
  VisualCaptureResult,
  VisualCaptureViewport,
  VisualDomMetrics,
  VisualPixelMetrics,
  VisualPreviewTone,
} from './types.js';

export type VisualAuditSeverity = 'error' | 'warning' | 'info';
export type VisualAuditVerdict = 'pass' | 'warn' | 'fail';

export interface VisualContrastWarning {
  readonly selector: string;
  readonly ratio: number;
  readonly minimumRatio: number;
  readonly foreground: string;
  readonly background: string;
  readonly textSample: string;
}

export interface VisualExtendedDomMetrics extends VisualDomMetrics {
  readonly contrastWarningCount?: number;
  readonly contrastWarnings?: readonly VisualContrastWarning[];
}

export interface VisualAuditIssue {
  readonly code:
    | 'visual.horizontal_overflow'
    | 'visual.broken_image'
    | 'visual.blank_frame'
    | 'visual.empty_section'
    | 'visual.console_error'
    | 'visual.invisible_text'
    | 'visual.low_contrast'
    | 'visual.capture_failed';
  readonly severity: VisualAuditSeverity;
  readonly viewport: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface VisualViewportAuditSummary {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly ok: boolean;
  readonly bytes: number;
  readonly mimeType: 'image/webp' | 'image/png';
  readonly domMetrics?: VisualExtendedDomMetrics;
  readonly pixelMetrics?: VisualPixelMetrics;
  readonly error?: string;
}

export interface VisualAuditSummary {
  readonly verdict: VisualAuditVerdict;
  readonly score: number;
  readonly available: boolean;
  readonly backend: VisualCaptureBackend;
  readonly reason?: string;
  readonly installGuidance?: string;
  readonly issues: readonly VisualAuditIssue[];
  readonly errorCount: number;
  readonly warningCount: number;
  readonly viewportSummaries: readonly VisualViewportAuditSummary[];
}

export interface VisualContrastAlert {
  readonly source: 'theme' | 'dom';
  readonly pair: string;
  readonly ratio: number;
  readonly minimumRatio: number;
  readonly foreground: string;
  readonly background: string;
  readonly viewport?: string;
  readonly sample?: string;
}

export const NO_CAPTURE_BACKEND_GUIDANCE =
  '未检测到可用截图环境。请打开 Light Studio 桌面端，或在本机安装 Microsoft Edge / Google Chrome / Chromium（也可通过环境变量 PSB_HEADLESS_BROWSER 指定可执行文件路径）。';

/**
 * 构建用于板块/原型缩略图截取的标准 640px 视口规格（供 Closeout 工厂串联复用）。
 */
export function buildThumbViewportSpec(tone: VisualPreviewTone = 'dark'): VisualCaptureViewport {
  return {
    name: 'thumb',
    width: 640,
    height: 400,
    deviceScaleFactor: 1,
    fullPage: true,
    tone,
  };
}

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export function parseCssColorToRgb(raw: string): RgbColor | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : { r, g, b };
    }
    return null;
  }
  const match =
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/u.exec(
      trimmed,
    );
  if (match === null) {
    return null;
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const alphaRaw = match[4];
  if (alphaRaw !== undefined) {
    const alpha = alphaRaw.endsWith('%') ? Number.parseFloat(alphaRaw) / 100 : Number(alphaRaw);
    if (Number.isFinite(alpha) && alpha <= 0.01) {
      return null;
    }
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return null;
  }
  return {
    r: Math.max(0, Math.min(255, Math.round(r))),
    g: Math.max(0, Math.min(255, Math.round(g))),
    b: Math.max(0, Math.min(255, Math.round(b))),
  };
}

function linearizeChannel(channel255: number): number {
  const s = channel255 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: RgbColor): number {
  return (
    0.2126 * linearizeChannel(rgb.r) +
    0.7152 * linearizeChannel(rgb.g) +
    0.0722 * linearizeChannel(rgb.b)
  );
}

export function computeWcagContrastRatio(fg: RgbColor, bg: RgbColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

/**
 * 校检站点主题 `--psb-*` 色值组合的 WCAG AA 对比度（正文 >= 4.5，辅助/大号 >= 3.0）。
 */
export function evaluateThemeContrastAlerts(
  cssVariables: Readonly<Record<string, string>>,
): readonly VisualContrastAlert[] {
  const alerts: VisualContrastAlert[] = [];
  const pairs: ReadonlyArray<{
    readonly pair: string;
    readonly fgKey: string;
    readonly bgKey: string;
    readonly minimumRatio: number;
  }> = [
    { pair: 'ink-on-bg', fgKey: '--psb-ink', bgKey: '--psb-bg', minimumRatio: 4.5 },
    { pair: 'ink-on-bg-alt', fgKey: '--psb-ink', bgKey: '--psb-bg-alt', minimumRatio: 4.5 },
    { pair: 'muted-on-bg', fgKey: '--psb-muted', bgKey: '--psb-bg', minimumRatio: 3.0 },
    {
      pair: 'accent-ink-on-accent',
      fgKey: '--psb-accent-ink',
      bgKey: '--psb-accent',
      minimumRatio: 4.5,
    },
  ];
  for (const item of pairs) {
    const fgRaw = cssVariables[item.fgKey];
    const bgRaw = cssVariables[item.bgKey];
    if (fgRaw === undefined || bgRaw === undefined) {
      continue;
    }
    const fg = parseCssColorToRgb(fgRaw);
    const bg = parseCssColorToRgb(bgRaw);
    if (fg === null || bg === null) {
      continue;
    }
    const ratio = computeWcagContrastRatio(fg, bg);
    if (ratio < item.minimumRatio) {
      alerts.push({
        source: 'theme',
        pair: item.pair,
        ratio,
        minimumRatio: item.minimumRatio,
        foreground: fgRaw,
        background: bgRaw,
      });
    }
  }
  return alerts;
}

/**
 * 从原始像素缓冲区计算亮度统计与白屏/单色屏判定（支持 RGBA / BGRA / RGB）。
 */
export function computePixelMetricsFromBuffer(
  buffer: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4 = 4,
  order: 'rgba' | 'bgra' = 'rgba',
): VisualPixelMetrics {
  if (width <= 0 || height <= 0 || buffer.byteLength < width * height * channels) {
    return {
      width: Math.max(0, width),
      height: Math.max(0, height),
      lumaAvg: 0,
      lumaMin: 0,
      lumaMax: 0,
      isBlankFrame: true,
    };
  }
  const totalPixels = width * height;
  // 大图时做确定性步长采样（保持总样本 ~120,000 点内），既快又稳定。
  const stride = totalPixels > 120_000 ? Math.max(1, Math.floor(totalPixels / 120_000)) : 1;
  let sum = 0;
  let count = 0;
  let min = 255;
  let max = 0;
  for (let px = 0; px < totalPixels; px += stride) {
    const offset = px * channels;
    const c0 = buffer[offset] ?? 0;
    const c1 = buffer[offset + 1] ?? 0;
    const c2 = buffer[offset + 2] ?? 0;
    const r = order === 'bgra' ? c2 : c0;
    const g = c1;
    const b = order === 'bgra' ? c0 : c2;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += luma;
    count += 1;
    if (luma < min) min = luma;
    if (luma > max) max = luma;
  }
  const lumaAvg = count > 0 ? Math.round((sum / count) * 100) / 100 : 0;
  const lumaMin = Math.round(min * 100) / 100;
  const lumaMax = Math.round(max * 100) / 100;
  const isBlankFrame = count === 0 || lumaMax - lumaMin < 4;
  return {
    width,
    height,
    lumaAvg,
    lumaMin,
    lumaMax,
    isBlankFrame,
  };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 纯内存 PNG 解码并计算 `VisualPixelMetrics`（支持 8-bit Grayscale / RGB / Palette / Grayscale+A / RGBA）。
 */
export function decodePngPixelMetrics(pngBytes: Uint8Array): VisualPixelMetrics | null {
  if (
    pngBytes.byteLength < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47 ||
    pngBytes[4] !== 0x0d ||
    pngBytes[5] !== 0x0a ||
    pngBytes[6] !== 0x1a ||
    pngBytes[7] !== 0x0a
  ) {
    return null;
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Uint8Array[] = [];
  let palette: Uint8Array | null = null;

  while (offset + 12 <= pngBytes.byteLength) {
    const length =
      ((pngBytes[offset]! << 24) |
        (pngBytes[offset + 1]! << 16) |
        (pngBytes[offset + 2]! << 8) |
        pngBytes[offset + 3]!) >>>
      0;
    const type = String.fromCharCode(
      pngBytes[offset + 4]!,
      pngBytes[offset + 5]!,
      pngBytes[offset + 6]!,
      pngBytes[offset + 7]!,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBytes.byteLength) {
      return null;
    }
    const chunk = pngBytes.subarray(dataStart, dataEnd);
    if (type === 'IHDR' && length >= 13) {
      width = ((chunk[0]! << 24) | (chunk[1]! << 16) | (chunk[2]! << 8) | chunk[3]!) >>> 0;
      height = ((chunk[4]! << 24) | (chunk[5]! << 16) | (chunk[6]! << 8) | chunk[7]!) >>> 0;
      bitDepth = chunk[8]!;
      colorType = chunk[9]!;
      interlace = chunk[12]!;
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) {
    return null;
  }

  const samplesPerPixel =
    colorType === 0
      ? 1
      : colorType === 2
        ? 3
        : colorType === 3
          ? 1
          : colorType === 4
            ? 2
            : colorType === 6
              ? 4
              : 0;
  if (samplesPerPixel === 0) {
    return null;
  }

  const rowBytes = width * samplesPerPixel;
  const expectedLen = height * (1 + rowBytes);
  const MAX_PNG_INFLATE_BYTES = 128 * 1024 * 1024;
  if (
    !Number.isSafeInteger(expectedLen) ||
    expectedLen <= 0 ||
    expectedLen > MAX_PNG_INFLATE_BYTES
  ) {
    return null;
  }

  const compressed = Buffer.concat(idatChunks);
  let inflated: Buffer;
  try {
    inflated = inflateSync(compressed, { maxOutputLength: expectedLen });
  } catch {
    return null;
  }
  if (inflated.byteLength < expectedLen) {
    return null;
  }

  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(rowBytes);
  const curRow = new Uint8Array(rowBytes);

  for (let y = 0; y < height; y += 1) {
    const scanStart = y * (1 + rowBytes);
    const filterType = inflated[scanStart]!;
    for (let x = 0; x < rowBytes; x += 1) {
      const raw = inflated[scanStart + 1 + x]!;
      const left = x >= samplesPerPixel ? curRow[x - samplesPerPixel]! : 0;
      const up = prevRow[x]!;
      const upLeft = x >= samplesPerPixel ? prevRow[x - samplesPerPixel]! : 0;
      let val: number;
      switch (filterType) {
        case 0:
          val = raw;
          break;
        case 1:
          val = (raw + left) & 0xff;
          break;
        case 2:
          val = (raw + up) & 0xff;
          break;
        case 3:
          val = (raw + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          return null;
      }
      curRow[x] = val;
    }

    for (let x = 0; x < width; x += 1) {
      const outIdx = (y * width + x) * 4;
      const srcIdx = x * samplesPerPixel;
      if (colorType === 6) {
        rgba[outIdx] = curRow[srcIdx]!;
        rgba[outIdx + 1] = curRow[srcIdx + 1]!;
        rgba[outIdx + 2] = curRow[srcIdx + 2]!;
        rgba[outIdx + 3] = curRow[srcIdx + 3]!;
      } else if (colorType === 2) {
        rgba[outIdx] = curRow[srcIdx]!;
        rgba[outIdx + 1] = curRow[srcIdx + 1]!;
        rgba[outIdx + 2] = curRow[srcIdx + 2]!;
        rgba[outIdx + 3] = 255;
      } else if (colorType === 0) {
        const g = curRow[srcIdx]!;
        rgba[outIdx] = g;
        rgba[outIdx + 1] = g;
        rgba[outIdx + 2] = g;
        rgba[outIdx + 3] = 255;
      } else if (colorType === 4) {
        const g = curRow[srcIdx]!;
        rgba[outIdx] = g;
        rgba[outIdx + 1] = g;
        rgba[outIdx + 2] = g;
        rgba[outIdx + 3] = curRow[srcIdx + 1]!;
      } else if (colorType === 3 && palette !== null) {
        const pIdx = curRow[srcIdx]! * 3;
        rgba[outIdx] = palette[pIdx] ?? 0;
        rgba[outIdx + 1] = palette[pIdx + 1] ?? 0;
        rgba[outIdx + 2] = palette[pIdx + 2] ?? 0;
        rgba[outIdx + 3] = 255;
      }
    }
    prevRow.set(curRow);
  }

  return computePixelMetricsFromBuffer(rgba, width, height, 4, 'rgba');
}

/**
 * 确定性评估单次视觉截图结果，产出结构化审计问题列表、分数（0..100）与结论（pass | warn | fail）。
 */
export function evaluateVisualAudit(
  capture: VisualCaptureResult,
  extra?: { readonly extraContrastAlerts?: readonly VisualContrastAlert[] },
): VisualAuditSummary {
  const issues: VisualAuditIssue[] = [];
  const viewportSummaries: VisualViewportAuditSummary[] = [];
  let score = 100;

  if (!capture.available) {
    return {
      verdict: 'warn',
      score: 0,
      available: false,
      backend: capture.backend,
      ...(capture.reason === undefined ? {} : { reason: capture.reason }),
      ...(capture.reason === 'no-capture-backend'
        ? { installGuidance: NO_CAPTURE_BACKEND_GUIDANCE }
        : {}),
      issues: [],
      errorCount: 0,
      warningCount: 0,
      viewportSummaries: [],
    };
  }

  for (const vpResult of capture.viewports) {
    const vpName = vpResult.viewport.name;
    const domMetrics = vpResult.domMetrics as VisualExtendedDomMetrics | undefined;
    viewportSummaries.push({
      name: vpName,
      width: vpResult.viewport.width,
      height: vpResult.viewport.height,
      ok: vpResult.ok,
      bytes: vpResult.bytes,
      mimeType: vpResult.mimeType,
      ...(domMetrics === undefined ? {} : { domMetrics }),
      ...(vpResult.pixelMetrics === undefined ? {} : { pixelMetrics: vpResult.pixelMetrics }),
      ...(vpResult.error === undefined ? {} : { error: vpResult.error }),
    });

    if (!vpResult.ok) {
      issues.push({
        code: 'visual.capture_failed',
        severity: 'error',
        viewport: vpName,
        message: `视口 ${vpName} 截图失败：${vpResult.error ?? '未知错误'}`,
      });
      score -= 35;
      continue;
    }

    if (domMetrics !== undefined) {
      if (domMetrics.horizontalOverflowPx > 0) {
        issues.push({
          code: 'visual.horizontal_overflow',
          severity: 'error',
          viewport: vpName,
          message: `视口 ${vpName} 存在横向溢出 ${String(domMetrics.horizontalOverflowPx)}px（scrollWidth=${String(domMetrics.scrollWidth)} > viewport=${String(domMetrics.viewportWidth)}）`,
          details: {
            horizontalOverflowPx: domMetrics.horizontalOverflowPx,
            scrollWidth: domMetrics.scrollWidth,
            viewportWidth: domMetrics.viewportWidth,
          },
        });
        score -= 25;
      }

      if (domMetrics.brokenImageCount > 0) {
        issues.push({
          code: 'visual.broken_image',
          severity: 'error',
          viewport: vpName,
          message: `视口 ${vpName} 检测到 ${String(domMetrics.brokenImageCount)} 张图片加载失败或自然宽度为 0`,
          details: {
            brokenImageCount: domMetrics.brokenImageCount,
            totalImageCount: domMetrics.totalImageCount,
          },
        });
        score -= 25;
      }

      if (domMetrics.emptySectionCount > 0) {
        issues.push({
          code: 'visual.empty_section',
          severity: 'warning',
          viewport: vpName,
          message: `视口 ${vpName} 检测到 ${String(domMetrics.emptySectionCount)} 个空高度板块或主区域`,
          details: {
            emptySectionCount: domMetrics.emptySectionCount,
          },
        });
        score -= 10;
      }

      if (domMetrics.pageErrorCount > 0 || domMetrics.consoleErrorCount > 0) {
        const hasPageError = domMetrics.pageErrorCount > 0;
        issues.push({
          code: 'visual.console_error',
          severity: hasPageError ? 'error' : 'warning',
          viewport: vpName,
          message: `视口 ${vpName} 捕获 ${String(domMetrics.consoleErrorCount)} 条控制台错误与 ${String(domMetrics.pageErrorCount)} 条页面异常`,
          details: {
            consoleErrorCount: domMetrics.consoleErrorCount,
            pageErrorCount: domMetrics.pageErrorCount,
            consoleErrors: domMetrics.consoleErrors.slice(0, 10),
          },
        });
        score -= hasPageError ? 20 : 10;
      }

      if (domMetrics.invisibleTextCount > 0) {
        issues.push({
          code: 'visual.invisible_text',
          severity: 'warning',
          viewport: vpName,
          message: `视口 ${vpName} 检测到 ${String(domMetrics.invisibleTextCount)} 处不可见或透明文字节点`,
          details: {
            invisibleTextCount: domMetrics.invisibleTextCount,
          },
        });
        score -= 10;
      }

      const contrastCount =
        domMetrics.contrastWarningCount ?? domMetrics.contrastWarnings?.length ?? 0;
      if (contrastCount > 0) {
        issues.push({
          code: 'visual.low_contrast',
          severity: 'warning',
          viewport: vpName,
          message: `视口 ${vpName} 检测到 ${String(contrastCount)} 处文本对比度低于 WCAG AA 标准`,
          details: {
            contrastWarningCount: contrastCount,
            contrastWarnings: (domMetrics.contrastWarnings ?? []).slice(0, 5),
          },
        });
        score -= 10;
      }
    }

    if (vpResult.pixelMetrics !== undefined && vpResult.pixelMetrics.isBlankFrame) {
      issues.push({
        code: 'visual.blank_frame',
        severity: 'error',
        viewport: vpName,
        message: `视口 ${vpName} 截图为空白或纯色帧（luma=${String(vpResult.pixelMetrics.lumaMin)}..${String(vpResult.pixelMetrics.lumaMax)}）`,
        details: { ...vpResult.pixelMetrics },
      });
      score -= 35;
    }
  }

  for (const alert of extra?.extraContrastAlerts ?? []) {
    if (alert.source === 'theme') {
      issues.push({
        code: 'visual.low_contrast',
        severity: 'warning',
        viewport: 'theme',
        message: `主题令牌 ${alert.pair} 对比度 ${String(alert.ratio)} 低于建议值 ${String(alert.minimumRatio)}`,
        details: { ...alert },
      });
      score -= 5;
    }
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const errorCount = issues.filter((item) => item.severity === 'error').length;
  const warningCount = issues.filter((item) => item.severity === 'warning').length;
  const verdict: VisualAuditVerdict = errorCount > 0 ? 'fail' : warningCount > 0 ? 'warn' : 'pass';

  return {
    verdict,
    score: clampedScore,
    available: true,
    backend: capture.backend,
    issues,
    errorCount,
    warningCount,
    viewportSummaries,
  };
}

/**
 * 注入页面执行的只读 DOM 视觉与对比度探测函数源码（接收 `(expectedWidth, expectedHeight)`，返回 JSON 可序列化对象）。
 */
export function buildDomAuditProbeExpression(
  expectedWidth?: number,
  expectedHeight?: number,
): string {
  const wArg =
    typeof expectedWidth === 'number' && Number.isFinite(expectedWidth) && expectedWidth > 0
      ? String(Math.round(expectedWidth))
      : 'undefined';
  const hArg =
    typeof expectedHeight === 'number' && Number.isFinite(expectedHeight) && expectedHeight > 0
      ? String(Math.round(expectedHeight))
      : 'undefined';

  return `((expectedWidth, expectedHeight) => {
  const docEl = document.documentElement;
  const body = document.body;
  const innerW = Math.max(0, window.innerWidth || docEl?.clientWidth || 0);
  const innerH = Math.max(0, window.innerHeight || docEl?.clientHeight || 0);
  const viewportWidth = typeof expectedWidth === 'number' && expectedWidth > 0 ? expectedWidth : innerW;
  const viewportHeight = typeof expectedHeight === 'number' && expectedHeight > 0 ? expectedHeight : innerH;

  let maxUnclippedRight = 0;
  if (body) {
    const allEls = body.querySelectorAll('*');
    const limit = Math.min(allEls.length, 600);
    for (let i = 0; i < limit; i += 1) {
      const el = allEls[i];
      if (!el) continue;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      let clipped = false;
      let p = el.parentElement;
      while (p && p !== docEl) {
        const pcs = window.getComputedStyle(p);
        const ox = pcs.overflowX;
        if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') {
          clipped = true;
          break;
        }
        p = p.parentElement;
      }
      if (!clipped && rect.right > maxUnclippedRight) {
        maxUnclippedRight = rect.right;
      }
    }
  }

  const scrollWidth = Math.max(
    viewportWidth,
    Math.round(docEl?.scrollWidth || 0),
    Math.round(body?.scrollWidth || 0),
    Math.round(maxUnclippedRight),
  );
  const scrollHeight = Math.max(0, Math.round(docEl?.scrollHeight || 0), Math.round(body?.scrollHeight || 0));
  const horizontalOverflowPx = Math.max(0, scrollWidth - viewportWidth);

  const imgs = Array.from(document.querySelectorAll('img'));
  let brokenImageCount = 0;
  for (const img of imgs) {
    const style = window.getComputedStyle(img);
    if (style.display === 'none') continue;
    if (!img.complete || img.naturalWidth === 0) {
      brokenImageCount += 1;
    }
  }

  const sectionCandidates = Array.from(
    document.querySelectorAll('section, main#psb-main, [data-block-instance]'),
  );
  let emptySectionCount = 0;
  for (const sec of sectionCandidates) {
    const style = window.getComputedStyle(sec);
    if (style.display === 'none') continue;
    const rect = sec.getBoundingClientRect();
    if (rect.height < 2) {
      emptySectionCount += 1;
    }
  }

  const rawText = (body?.innerText || '').trim();
  const textLength = rawText.length;

  let invisibleTextCount = 0;
  const contrastWarnings = [];
  const parseRgba = (str) => {
    const m = /^rgba?\\(\\s*([\\d.]+)\\s*[,\\s]\\s*([\\d.]+)\\s*[,\\s]\\s*([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+))?\\s*\\)$/i.exec(String(str || ''));
    if (!m) return null;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number.isFinite(a) ? a : 1 };
  };
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  const contrast = (c1, c2) => {
    const l1 = lum(c1);
    const l2 = lum(c2);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  const resolveEffectiveBg = (el) => {
    let cur = el;
    while (cur) {
      const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0.05) return bg;
      cur = cur.parentElement;
    }
    const htmlBg = docEl ? parseRgba(window.getComputedStyle(docEl).backgroundColor) : null;
    if (htmlBg && htmlBg.a > 0.05) return htmlBg;
    return { r: 255, g: 255, b: 255, a: 1 };
  };

  const textNodes = Array.from(document.querySelectorAll('h1,h2,h3,h4,p,a,button,figcaption,li,span'));
  let checked = 0;
  for (const el of textNodes) {
    if (checked >= 80) break;
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent || '').trim())
      .join(' ')
      .trim();
    if (!directText) continue;
    checked += 1;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') {
      invisibleTextCount += 1;
      continue;
    }
    const fg = parseRgba(cs.color);
    if (Number(cs.opacity) === 0 || (fg && fg.a === 0)) {
      invisibleTextCount += 1;
      continue;
    }
    if (fg && contrastWarnings.length < 10) {
      const bg = resolveEffectiveBg(el);
      const ratio = contrast(fg, bg);
      const fontSize = Number.parseFloat(cs.fontSize) || 16;
      const fontWeight = Number.parseInt(cs.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const minRatio = isLarge ? 3.0 : 4.5;
      if (ratio < minRatio) {
        contrastWarnings.push({
          selector: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''),
          ratio,
          minimumRatio: minRatio,
          foreground: cs.color,
          background: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')',
          textSample: directText.slice(0, 40),
        });
      }
    }
  }

  return {
    viewportWidth,
    viewportHeight,
    scrollWidth,
    scrollHeight,
    horizontalOverflowPx,
    brokenImageCount,
    totalImageCount: imgs.length,
    emptySectionCount,
    textLength,
    invisibleTextCount,
    contrastWarningCount: contrastWarnings.length,
    contrastWarnings,
  };
})(${wArg}, ${hArg})`;
}

export const DOM_AUDIT_PROBE_EXPRESSION = buildDomAuditProbeExpression();
