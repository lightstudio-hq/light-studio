import { readFile } from 'node:fs/promises';
import sharp, { type Sharp } from 'sharp';

export type WatermarkPosition =
  'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

export interface VariantWatermarkConfig {
  readonly enabled: boolean;
  readonly mode: 'text' | 'logo';
  readonly text?: string;
  readonly position?: WatermarkPosition;
  readonly opacity?: number;
  readonly scale?: number;
  readonly margin?: number;
  readonly logoAbsPath?: string | null;
  readonly logoSha256?: string | null;
}

export interface VariantExifFrameMeta {
  readonly title?: string | null;
  readonly author?: string | null;
  readonly camera?: string | null;
  readonly lens?: string | null;
  readonly focalLength?: string | null;
  readonly aperture?: string | null;
  readonly shutter?: string | null;
  readonly iso?: number | null;
  readonly capturedAt?: string | null;
}

export interface VariantExifFrameFields {
  readonly camera?: boolean;
  readonly lens?: boolean;
  readonly exposure?: boolean;
  readonly year?: boolean;
  readonly title?: boolean;
  readonly author?: boolean;
}

export interface VariantExifFrameConfig {
  readonly enabled: boolean;
  readonly theme?: 'paper' | 'ink';
  readonly borderRatio?: number;
  readonly fields?: VariantExifFrameFields;
  readonly meta?: VariantExifFrameMeta;
}

export interface VariantProtectionConfig {
  readonly watermark?: VariantWatermarkConfig;
  readonly exifFrame?: VariantExifFrameConfig;
}

const FONT_STACK =
  "system-ui, -apple-system, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', 'DejaVu Sans', 'Liberation Sans', sans-serif";

function clampNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function roundMetric(value: number): number {
  return Math.round(value * 10000) / 10000;
}

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'grapheme' });

function splitGraphemes(text: string): string[] {
  return Array.from(GRAPHEME_SEGMENTER.segment(text), (item) => item.segment);
}

function fitSingleLine(
  text: string,
  initialSize: number,
  maxWidth: number,
  minSize = 8,
): {
  text: string;
  size: number;
} {
  let size = initialSize;
  while (size > minSize && estimateTextWidth(text, size) > maxWidth) {
    size -= 1;
  }
  if (estimateTextWidth(text, size) <= maxWidth) {
    return { text, size };
  }
  const clusters = splitGraphemes(text);
  while (clusters.length > 1 && estimateTextWidth(`${clusters.join('')}…`, size) > maxWidth) {
    clusters.pop();
  }
  return { text: `${clusters.join('')}…`, size };
}

function sanitizeText(raw: string | null | undefined, maxLen = 120): string {
  if (typeof raw !== 'string') {
    return '';
  }
  let out = '';
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code !== 0x7f && (code < 0xd800 || code > 0xdfff)) {
      out += ch;
    }
  }
  return splitGraphemes(out.trim()).slice(0, maxLen).join('');
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** 与 @psb/core-schema `computeExifFrameStripHeight` 保持严格逐像素一致。 */
export function computeExifFrameStripHeight(
  photoWidth: number,
  photoHeight: number,
  borderRatio = 0.12,
): number {
  const safeRatio = clampNumber(borderRatio, 0.12, 0.08, 0.24);
  const minSide = Math.max(1, Math.min(photoWidth, photoHeight));
  return Math.max(24, Math.round(minSide * safeRatio));
}

/** 与 @psb/core-schema `computeExifFrameTotalHeight` 保持严格逐像素一致。 */
export function computeExifFrameTotalHeight(
  photoWidth: number,
  photoHeight: number,
  borderRatio = 0.12,
): number {
  return photoHeight + computeExifFrameStripHeight(photoWidth, photoHeight, borderRatio);
}

export function isWatermarkActive(watermark: VariantWatermarkConfig | undefined): boolean {
  if (watermark === undefined || !watermark.enabled) {
    return false;
  }
  if (watermark.mode === 'logo') {
    return (
      (typeof watermark.logoAbsPath === 'string' && watermark.logoAbsPath.trim().length > 0) ||
      sanitizeText(watermark.text).length > 0
    );
  }
  return sanitizeText(watermark.text).length > 0;
}

export function isExifFrameActive(exifFrame: VariantExifFrameConfig | undefined): boolean {
  return exifFrame !== undefined && exifFrame.enabled === true;
}

export function hasActiveProtection(protection: VariantProtectionConfig | undefined): boolean {
  if (protection === undefined) {
    return false;
  }
  return isWatermarkActive(protection.watermark) || isExifFrameActive(protection.exifFrame);
}

export function computeExpectedVariantHeight(
  width: number,
  sourceWidth: number,
  sourceHeight: number,
  protection: VariantProtectionConfig | undefined,
): number {
  const safeSourceWidth = Math.max(1, sourceWidth);
  const safeSourceHeight = Math.max(1, sourceHeight);
  const photoHeight = Math.max(1, Math.round((width * safeSourceHeight) / safeSourceWidth));
  if (!isExifFrameActive(protection?.exifFrame)) {
    return photoHeight;
  }
  return computeExifFrameTotalHeight(width, photoHeight, protection?.exifFrame?.borderRatio);
}

function extractYearOnly(capturedAt: string | null | undefined): string {
  if (typeof capturedAt !== 'string') {
    return '';
  }
  const match = /^(\d{4})/u.exec(capturedAt.trim());
  return match?.[1] ?? '';
}

function buildExifFrameLines(exifFrame: VariantExifFrameConfig): {
  readonly leftLine: string;
  readonly rightLine: string;
} {
  const meta = exifFrame.meta ?? {};
  const fields = {
    camera: exifFrame.fields?.camera ?? true,
    lens: exifFrame.fields?.lens ?? true,
    exposure: exifFrame.fields?.exposure ?? true,
    year: exifFrame.fields?.year ?? false,
    title: exifFrame.fields?.title ?? true,
    author: exifFrame.fields?.author ?? true,
  };

  const leftParts: string[] = [];
  const title = fields.title ? sanitizeText(meta.title, 64) : '';
  const author = fields.author ? sanitizeText(meta.author, 48) : '';
  const camera = fields.camera ? sanitizeText(meta.camera, 48) : '';
  const lens = fields.lens ? sanitizeText(meta.lens, 48) : '';

  if (title.length > 0) {
    leftParts.push(title);
  }
  if (author.length > 0 && author !== title) {
    leftParts.push(author);
  }
  if (camera.length > 0) {
    leftParts.push(camera);
  }
  if (lens.length > 0) {
    leftParts.push(lens);
  }

  const rightParts: string[] = [];
  if (fields.exposure) {
    const focal = sanitizeText(meta.focalLength, 24);
    const aperture = sanitizeText(meta.aperture, 24);
    const shutter = sanitizeText(meta.shutter, 24);
    const iso =
      typeof meta.iso === 'number' && Number.isFinite(meta.iso) && meta.iso > 0
        ? `ISO ${Math.round(meta.iso)}`
        : '';
    for (const part of [focal, aperture, shutter, iso]) {
      if (part.length > 0) {
        rightParts.push(part);
      }
    }
  }
  if (fields.year) {
    const year = extractYearOnly(meta.capturedAt);
    if (year.length > 0) {
      rightParts.push(year);
    }
  }

  // 严格边界：绝不接触更不拼接任何 GPS 经纬度。
  return {
    leftLine: leftParts.join(' · '),
    rightLine: rightParts.join(' · '),
  };
}

/**
 * 归一化保护配置供缓存摘要使用。
 *
 * 刻意只保留会影响实际输出像素的规范化字段，并忽略任何与渲染无关或隐私敏感字段。
 */
export function normalizeProtectionForDigest(
  protection: VariantProtectionConfig | undefined,
): Record<string, unknown> | null {
  if (!hasActiveProtection(protection)) {
    return null;
  }
  const result: Record<string, unknown> = {};
  if (isWatermarkActive(protection?.watermark) && protection?.watermark !== undefined) {
    const wm = protection.watermark;
    result['watermark'] = {
      mode: wm.mode,
      text: sanitizeText(wm.text),
      position: wm.position ?? 'bottom-right',
      opacity: roundMetric(clampNumber(wm.opacity, 0.45, 0.1, 0.95)),
      scale: roundMetric(clampNumber(wm.scale, 0.16, 0.05, 0.4)),
      margin: roundMetric(clampNumber(wm.margin, 0.03, 0.01, 0.15)),
      logoSha256: wm.mode === 'logo' ? (wm.logoSha256 ?? null) : null,
    };
  }
  if (isExifFrameActive(protection?.exifFrame) && protection?.exifFrame !== undefined) {
    const frame = protection.exifFrame;
    const lines = buildExifFrameLines(frame);
    result['exifFrame'] = {
      theme: frame.theme ?? 'paper',
      borderRatio: roundMetric(clampNumber(frame.borderRatio, 0.12, 0.08, 0.24)),
      leftLine: lines.leftLine,
      rightLine: lines.rightLine,
    };
  }
  return result;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    units += code > 0x2e80 ? 1.05 : 0.62;
  }
  return Math.max(fontSize, Math.ceil(units * fontSize));
}

function computeOverlayOrigin(
  canvasW: number,
  canvasH: number,
  boxW: number,
  boxH: number,
  position: WatermarkPosition,
  marginPx: number,
): { readonly left: number; readonly top: number } {
  const maxLeft = Math.max(0, canvasW - boxW);
  const maxTop = Math.max(0, canvasH - boxH);
  const padX = Math.min(marginPx, Math.floor(maxLeft / 2));
  const padY = Math.min(marginPx, Math.floor(maxTop / 2));
  switch (position) {
    case 'top-left':
      return { left: padX, top: padY };
    case 'top-right':
      return { left: Math.max(0, canvasW - boxW - padX), top: padY };
    case 'bottom-left':
      return { left: padX, top: Math.max(0, canvasH - boxH - padY) };
    case 'center':
      return {
        left: Math.max(0, Math.round((canvasW - boxW) / 2)),
        top: Math.max(0, Math.round((canvasH - boxH) / 2)),
      };
    case 'bottom-right':
    default:
      return {
        left: Math.max(0, canvasW - boxW - padX),
        top: Math.max(0, canvasH - boxH - padY),
      };
  }
}

async function renderTextWatermarkOverlay(
  photoW: number,
  photoH: number,
  watermark: VariantWatermarkConfig,
): Promise<{ readonly buffer: Buffer; readonly left: number; readonly top: number } | null> {
  const label = sanitizeText(watermark.text, 120);
  if (label.length === 0 || photoW < 16 || photoH < 16) {
    return null;
  }
  const scale = clampNumber(watermark.scale, 0.16, 0.05, 0.4);
  const opacity = clampNumber(watermark.opacity, 0.45, 0.1, 0.95);
  const marginRatio = clampNumber(watermark.margin, 0.03, 0.01, 0.15);
  const position = watermark.position ?? 'bottom-right';
  const minSide = Math.min(photoW, photoH);
  const marginPx = Math.max(4, Math.round(minSide * marginRatio));

  const maxTargetWidth = Math.max(24, Math.floor(photoW * Math.min(0.82, scale * 2.2)));
  let fontSize = Math.max(10, Math.round(minSide * scale * 0.28));
  while (fontSize > 10 && estimateTextWidth(label, fontSize) + 16 > maxTargetWidth) {
    fontSize -= 1;
  }

  const padX = Math.max(8, Math.round(fontSize * 0.5));
  const padY = Math.max(4, Math.round(fontSize * 0.35));
  const maxTextWidth = Math.max(16, photoW - padX * 2);
  const fittedLabel =
    estimateTextWidth(label, fontSize) + padX * 2 > photoW
      ? fitSingleLine(label, fontSize, maxTextWidth, 8)
      : { text: label, size: fontSize };
  fontSize = fittedLabel.size;
  const displayLabel = fittedLabel.text;
  const boxW = Math.min(photoW, estimateTextWidth(displayLabel, fontSize) + padX * 2);
  const boxH = Math.min(photoH, Math.ceil(fontSize * 1.4) + padY * 2);
  const { left, top } = computeOverlayOrigin(photoW, photoH, boxW, boxH, position, marginPx);

  const shadowAlpha = roundMetric(Math.min(0.85, opacity * 0.72));
  const fillAlpha = roundMetric(opacity);
  const escaped = escapeXml(displayLabel);
  const textY = Math.round(boxH / 2 + fontSize * 0.34);
  const textX = Math.round(boxW / 2);

  const textSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${boxW}" height="${boxH}" viewBox="0 0 ${boxW} ${boxH}">` +
      `<text x="${textX + 1}" y="${textY + 1}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="600" letter-spacing="0.04em" fill="#000000" fill-opacity="${shadowAlpha}">${escaped}</text>` +
      `<text x="${textX}" y="${textY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="600" letter-spacing="0.04em" fill="#ffffff" fill-opacity="${fillAlpha}">${escaped}</text>` +
      `</svg>`,
    'utf8',
  );

  try {
    const buffer = await sharp(textSvg).png().toBuffer();
    return { buffer, left, top };
  } catch {
    // 极端无字体环境下兜底输出纯矢量极简角标框，确保绝不崩溃。
    const fallbackSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${boxW}" height="${boxH}" viewBox="0 0 ${boxW} ${boxH}">` +
        `<rect x="1" y="1" width="${Math.max(2, boxW - 2)}" height="${Math.max(2, boxH - 2)}" rx="4" fill="#ffffff" fill-opacity="${roundMetric(opacity * 0.25)}" stroke="#ffffff" stroke-opacity="${fillAlpha}" stroke-width="1.5"/>` +
        `</svg>`,
      'utf8',
    );
    const buffer = await sharp(fallbackSvg).png().toBuffer();
    return { buffer, left, top };
  }
}

async function renderLogoWatermarkOverlay(
  photoW: number,
  photoH: number,
  watermark: VariantWatermarkConfig,
): Promise<{ readonly buffer: Buffer; readonly left: number; readonly top: number } | null> {
  const logoAbsPath = watermark.logoAbsPath;
  if (
    typeof logoAbsPath !== 'string' ||
    logoAbsPath.trim().length === 0 ||
    photoW < 16 ||
    photoH < 16
  ) {
    return renderTextWatermarkOverlay(photoW, photoH, watermark);
  }

  let logoBytes: Buffer;
  try {
    logoBytes = await readFile(logoAbsPath);
  } catch {
    return renderTextWatermarkOverlay(photoW, photoH, watermark);
  }

  const scale = clampNumber(watermark.scale, 0.16, 0.05, 0.4);
  const opacity = clampNumber(watermark.opacity, 0.45, 0.1, 0.95);
  const marginRatio = clampNumber(watermark.margin, 0.03, 0.01, 0.15);
  const position = watermark.position ?? 'bottom-right';
  const minSide = Math.min(photoW, photoH);
  const marginPx = Math.max(4, Math.round(minSide * marginRatio));
  const targetW = Math.max(12, Math.round(photoW * scale));
  const maxH = Math.max(12, Math.round(photoH * 0.38));

  try {
    const { data, info } = await sharp(logoBytes)
      .rotate()
      .resize({ width: targetW, height: maxH, fit: 'inside', withoutEnlargement: false })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixels = Buffer.from(data);
    for (let index = 3; index < pixels.length; index += 4) {
      const alpha = pixels[index];
      if (alpha !== undefined) {
        pixels[index] = Math.round(alpha * opacity);
      }
    }

    const buffer = await sharp(pixels, {
      raw: { width: info.width, height: info.height, channels: 4 },
    })
      .png()
      .toBuffer();
    const { left, top } = computeOverlayOrigin(
      photoW,
      photoH,
      info.width,
      info.height,
      position,
      marginPx,
    );
    return { buffer, left, top };
  } catch {
    return renderTextWatermarkOverlay(photoW, photoH, watermark);
  }
}

function buildExifFrameStripSvg(
  width: number,
  stripH: number,
  exifFrame: VariantExifFrameConfig,
): Buffer {
  const theme = exifFrame.theme ?? 'paper';
  const bg = theme === 'ink' ? '#141416' : '#f7f6f2';
  const primary = theme === 'ink' ? '#f4f4f5' : '#18181b';
  const secondary = theme === 'ink' ? '#a1a1aa' : '#52525b';
  const divider = theme === 'ink' ? 'rgba(255,255,255,0.14)' : 'rgba(24,24,27,0.12)';

  const { leftLine, rightLine } = buildExifFrameLines(exifFrame);
  const padX = Math.max(12, Math.round(width * 0.032));
  const mainSize = Math.max(9, Math.min(20, Math.round(stripH * 0.25)));
  const subSize = Math.max(8, Math.min(17, Math.round(stripH * 0.21)));

  const hasBoth = leftLine.length > 0 && rightLine.length > 0;
  const availableW = Math.max(40, width - padX * 2);
  const singleLineOverflow =
    hasBoth &&
    estimateTextWidth(leftLine, mainSize) + estimateTextWidth(rightLine, subSize) + 16 > availableW;
  const compactMode = (width < 560 || singleLineOverflow) && hasBoth;

  if (compactMode) {
    const topY = Math.round(stripH * 0.44);
    const botY = Math.round(stripH * 0.76);
    const fittedLeft = fitSingleLine(leftLine, mainSize, availableW);
    const fittedRight = fitSingleLine(rightLine, subSize, availableW);
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${stripH}" viewBox="0 0 ${width} ${stripH}">` +
        `<rect x="0" y="0" width="${width}" height="${stripH}" fill="${bg}"/>` +
        `<line x1="0" y1="0.5" x2="${width}" y2="0.5" stroke="${divider}" stroke-width="1"/>` +
        `<text x="${padX}" y="${topY}" text-anchor="start" font-family="${FONT_STACK}" font-size="${fittedLeft.size}" font-weight="600" fill="${primary}">${escapeXml(fittedLeft.text)}</text>` +
        `<text x="${padX}" y="${botY}" text-anchor="start" font-family="${FONT_STACK}" font-size="${fittedRight.size}" font-weight="400" fill="${secondary}">${escapeXml(fittedRight.text)}</text>` +
        `</svg>`,
      'utf8',
    );
  }

  const baselineY = Math.round(stripH * 0.56 + mainSize * 0.16);
  const fittedLeft = leftLine.length > 0 ? fitSingleLine(leftLine, mainSize, availableW) : null;
  const fittedRight = rightLine.length > 0 ? fitSingleLine(rightLine, subSize, availableW) : null;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${stripH}" viewBox="0 0 ${width} ${stripH}">` +
      `<rect x="0" y="0" width="${width}" height="${stripH}" fill="${bg}"/>` +
      `<line x1="0" y1="0.5" x2="${width}" y2="0.5" stroke="${divider}" stroke-width="1"/>` +
      (fittedLeft !== null
        ? `<text x="${padX}" y="${baselineY}" text-anchor="start" font-family="${FONT_STACK}" font-size="${fittedLeft.size}" font-weight="600" fill="${primary}">${escapeXml(fittedLeft.text)}</text>`
        : '') +
      (fittedRight !== null
        ? `<text x="${width - padX}" y="${baselineY}" text-anchor="end" font-family="${FONT_STACK}" font-size="${fittedRight.size}" font-weight="400" fill="${secondary}">${escapeXml(fittedRight.text)}</text>`
        : '') +
      `</svg>`,
    'utf8',
  );
}

/**
 * 对已完成缩放的无损内存图像执行「先照片区水印、后底部 EXIF 画廊装裱」合成。
 *
 * 严格保持原片只读不改；不调用 `.withMetadata()`，确保不泄露任何 EXIF/GPS。
 */
export async function applyProtectionTransform(
  resizedPngBuffer: Buffer,
  photoW: number,
  photoH: number,
  protection: VariantProtectionConfig | undefined,
): Promise<{ readonly pipeline: Sharp; readonly width: number; readonly height: number }> {
  let workingBuffer = resizedPngBuffer;
  const workingW = Math.max(1, photoW);
  let workingH = Math.max(1, photoH);

  // 第一步：只在图像本体区域合成水印（防止水印落在 EXIF 底框文字区域内）。
  if (isWatermarkActive(protection?.watermark) && protection?.watermark !== undefined) {
    const overlay =
      protection.watermark.mode === 'logo'
        ? await renderLogoWatermarkOverlay(workingW, workingH, protection.watermark)
        : await renderTextWatermarkOverlay(workingW, workingH, protection.watermark);
    if (overlay !== null) {
      workingBuffer = await sharp(workingBuffer)
        .keepIccProfile()
        .composite([{ input: overlay.buffer, left: overlay.left, top: overlay.top }])
        .png({ compressionLevel: 0 })
        .toBuffer();
    }
  }

  // 第二步：若启用相机参数底框，向下无损延展画廊衬边并压印非 GPS 参数。
  if (isExifFrameActive(protection?.exifFrame) && protection?.exifFrame !== undefined) {
    const frame = protection.exifFrame;
    const stripH = computeExifFrameStripHeight(workingW, workingH, frame.borderRatio);
    const bg =
      frame.theme === 'ink'
        ? { r: 20, g: 20, b: 22, alpha: 1 }
        : { r: 247, g: 246, b: 242, alpha: 1 };

    const extendedBuffer = await sharp(workingBuffer)
      .keepIccProfile()
      .extend({ bottom: stripH, background: bg })
      .png({ compressionLevel: 0 })
      .toBuffer();

    const stripSvg = buildExifFrameStripSvg(workingW, stripH, frame);
    let stripRaster: Buffer;
    try {
      stripRaster = await sharp(stripSvg).png().toBuffer();
    } catch {
      const solidBg = frame.theme === 'ink' ? '#141416' : '#f7f6f2';
      stripRaster = await sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${workingW}" height="${stripH}"><rect width="${workingW}" height="${stripH}" fill="${solidBg}"/></svg>`,
          'utf8',
        ),
      )
        .png()
        .toBuffer();
    }

    const totalH = workingH + stripH;
    workingBuffer = await sharp(extendedBuffer)
      .keepIccProfile()
      .composite([{ input: stripRaster, left: 0, top: workingH }])
      .png({ compressionLevel: 0 })
      .toBuffer();
    workingH = totalH;
  }

  return {
    pipeline: sharp(workingBuffer).keepIccProfile(),
    width: workingW,
    height: workingH,
  };
}
