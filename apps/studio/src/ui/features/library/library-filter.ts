/**
 * 素材库的展示过滤与 EXIF / 引用判定（纯函数；react-refresh 要求组件文件只导出
 * 组件，所以单独成文件）。校验与媒体分型的权威在服务端，这里只做展示过滤与只读摘要组装。
 *
 * 隐私红线：严禁在此读取、格式化或展示任何 GPS 经纬度坐标（exif.location 恒忽略）。
 */
import { pickLocalizedText as pickI18nLocalizedText } from '@psb/i18n';
import { formatDate, formatDateTime } from '@psb/ui-kit';

import type {
  AssetSummaryView,
  AssetUsageView,
  ExifSummaryView,
  Localized,
  ParamItemView,
} from '../../data/types.js';

/** 类型筛选的三个取值（image / video 按 `mime` 前缀判定，与导入链路的媒体分型一致）。 */
export type LibraryKindFilter = 'all' | 'image' | 'video';

/** EXIF 参数状态筛选。 */
export type LibraryExifFilter = 'all' | 'has-exif' | 'missing-exif';

/** 引用状态筛选。 */
export type LibraryUsageFilter = 'all' | 'used' | 'unused';

/** usage 是否「被引用」：有单图作品，或出现在任一组照的 members 里。 */
export function isUsed(usage: AssetUsageView): boolean {
  return usage.singleWorkId !== null || usage.seriesWorkIds.length > 0;
}

/** 是否已具备成功读取的相机参数（与服务端补扫跳过条件 `exif !== null && exif.readOk` 对齐）。 */
export function hasExifData(asset: AssetSummaryView): boolean {
  return asset.exif !== undefined && asset.exif !== null && asset.exif.readOk;
}

export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** 过滤规则（纯函数，单测直接断言）。 */
export function filterAssets(
  assets: readonly AssetSummaryView[],
  query: string,
  kind: LibraryKindFilter,
  exifFilter: LibraryExifFilter = 'all',
  usageFilter: LibraryUsageFilter = 'all',
  usageById?: Readonly<Record<string, AssetUsageView>>,
): readonly AssetSummaryView[] {
  const needle = query.trim().toLowerCase();
  return assets.filter((asset) => {
    if (kind === 'image' && !asset.mime.startsWith('image/')) {
      return false;
    }
    if (kind === 'video' && !asset.mime.startsWith('video/')) {
      return false;
    }
    if (exifFilter === 'has-exif' && !hasExifData(asset)) {
      return false;
    }
    if (exifFilter === 'missing-exif' && hasExifData(asset)) {
      return false;
    }
    if (usageFilter !== 'all' && usageById !== undefined) {
      const usage = usageById[asset.id];
      const used = usage !== undefined && isUsed(usage);
      if (usageFilter === 'used' && !used) {
        return false;
      }
      if (usageFilter === 'unused' && used) {
        return false;
      }
    }
    if (needle.length === 0) {
      return true;
    }
    const matchesLocalized = (map: Localized<string> | undefined): boolean =>
      map !== undefined &&
      Object.values(map).some(
        (val) => typeof val === 'string' && val.toLowerCase().includes(needle),
      );
    return (
      asset.title.toLowerCase().includes(needle) ||
      fileNameOf(asset.path).toLowerCase().includes(needle) ||
      matchesLocalized(asset.titleLocalized) ||
      matchesLocalized(asset.locationName) ||
      matchesLocalized(asset.text)
    );
  });
}

export type ExifDisplayFieldKey =
  'capturedAt' | 'camera' | 'lens' | 'focalLength' | 'aperture' | 'shutter' | 'iso';

export interface ExifDisplayRow {
  readonly key: ExifDisplayFieldKey;
  readonly value: string;
}

/** 固定 7 项标准 EXIF 字段键集合，用于与 `asset.params` 去重，避免侧栏重复输出两遍 EXIF。 */
export const EXIF_DISPLAY_FIELD_KEYS: ReadonlySet<string> = new Set<string>([
  'capturedAt',
  'camera',
  'lens',
  'focalLength',
  'aperture',
  'shutter',
  'iso',
]);

/**
 * 将原始 ISO / EXIF 拍摄时间格式化为本地可读的 `YYYY-MM-DD HH:mm:ss`（纯日期输出 `YYYY-MM-DD`），
 * 统一委派 `@psb/ui-kit` 共享格式化工具，消除原始 UTC 时间戳暴露（V2-08）。
 */
export function formatExifTimestamp(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return trimmed;
  }
  const dateOnlyColon = /^(\d{4}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (dateOnlyColon !== null) {
    return (
      formatDate(`${dateOnlyColon[1]}-${dateOnlyColon[2]}-${dateOnlyColon[3]}`) ||
      `${dateOnlyColon[1]}-${dateOnlyColon[2]}-${dateOnlyColon[3]}`
    );
  }
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed)) {
    return formatDate(trimmed) || trimmed;
  }
  return formatDateTime(trimmed, { seconds: true }) || trimmed;
}

/** 对长 SHA 文件名做首尾保留、中间省略展示，避免窄检查器横向撑爆。 */
export function formatMiddleEllipsis(text: string, maxChars = 24): string {
  if (text.length <= maxChars || maxChars < 10) {
    return text;
  }
  const dotIdx = text.lastIndexOf('.');
  const ext = dotIdx > 0 && text.length - dotIdx <= 8 ? text.slice(dotIdx) : '';
  const tailLen = Math.max(6, ext.length + 4);
  const headLen = Math.max(6, maxChars - tailLen - 1);
  return `${text.slice(0, headLen)}…${text.slice(text.length - tailLen)}`;
}

/**
 * 提取只读 EXIF 展示行（缺值或 `readOk === false` 时统一回落 `unknownLabel`）。
 * 隐私红线：绝不提取 `location`（GPS 经纬度）。
 */
export function buildExifRows(
  exif: ExifSummaryView | null | undefined,
  unknownLabel: string,
): readonly ExifDisplayRow[] {
  const valid = exif !== undefined && exif !== null && exif.readOk;
  const pick = (raw: string | null | undefined): string => {
    if (!valid || raw === undefined || raw === null) {
      return unknownLabel;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : unknownLabel;
  };
  const capturedRaw = pick(exif?.capturedAt);
  const capturedValue =
    capturedRaw === unknownLabel ? unknownLabel : formatExifTimestamp(capturedRaw);
  const isoValue =
    valid && exif.iso !== null && Number.isFinite(exif.iso) ? String(exif.iso) : unknownLabel;
  return [
    { key: 'capturedAt', value: capturedValue },
    { key: 'camera', value: pick(exif?.camera) },
    { key: 'lens', value: pick(exif?.lens) },
    { key: 'focalLength', value: pick(exif?.focalLength) },
    { key: 'aperture', value: pick(exif?.aperture) },
    { key: 'shutter', value: pick(exif?.shutter) },
    { key: 'iso', value: isoValue },
  ];
}

function canonicalizeExifComparisonValue(key: string, raw: string): string {
  const collapsed = raw.trim().replace(/\s+/gu, ' ');
  if (collapsed.length === 0) {
    return '';
  }
  switch (key) {
    case 'capturedAt':
      return formatExifTimestamp(collapsed);
    case 'aperture': {
      const m = /^[fƒ]\s*\/?\s*(\d+(?:\.\d+)?)$/iu.exec(collapsed);
      if (m !== null) {
        const num = Number.parseFloat(m[1]!);
        return Number.isFinite(num) ? `f/${String(num)}` : `f/${m[1]!.toLowerCase()}`;
      }
      return collapsed.toLowerCase();
    }
    case 'focalLength': {
      const m = /^(\d+(?:\.\d+)?)\s*mm$/iu.exec(collapsed);
      if (m !== null) {
        const num = Number.parseFloat(m[1]!);
        return Number.isFinite(num) ? `${String(num)}mm` : `${m[1]!.toLowerCase()}mm`;
      }
      return collapsed.toLowerCase();
    }
    case 'iso': {
      const m = /^(?:iso\s*)?(\d+)$/iu.exec(collapsed);
      return m !== null ? String(Number.parseInt(m[1]!, 10)) : collapsed.toLowerCase();
    }
    case 'shutter': {
      const m = /^(\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?)\s*(?:s|sec|secs|seconds?)?$/iu.exec(
        collapsed.replace(/\s*\/\s*/gu, '/'),
      );
      return m !== null ? `${m[1]!}s` : collapsed.toLowerCase();
    }
    default:
      return collapsed.toLowerCase();
  }
}

/**
 * 对 `asset.params` 执行去重过滤：
 * - 保留非标准 7 项的 EXIF 扩展字段（如白平衡、测光模式等），绝不误删真实元数据；
 * - 仅过滤与标准 7 项 EXIF 重复的 `source: 'exif'` 条目，以及与已展示 EXIF 值语义等价（忽略大小写与单位空格变体）的手动条目；
 * - 当标准 EXIF 某项为空（`unknownLabel`）或手动项覆盖为不同值时，完整保留手动参数。
 */
export function dedupeExifExtraParams(
  rawParams: readonly ParamItemView[],
  rows: readonly ExifDisplayRow[],
  unknownLabel = '—',
): readonly ParamItemView[] {
  if (rows.length === 0 || rawParams.length === 0) {
    return rawParams;
  }
  const renderedByKey = new Map<string, string>();
  for (const row of rows) {
    const trimmed = row.value.trim();
    if (trimmed.length > 0 && trimmed !== unknownLabel) {
      renderedByKey.set(row.key, canonicalizeExifComparisonValue(row.key, trimmed));
    }
  }
  return rawParams.filter((item) => {
    if (item.source === 'exif') {
      return !EXIF_DISPLAY_FIELD_KEYS.has(item.key);
    }
    if (!EXIF_DISPLAY_FIELD_KEYS.has(item.key)) {
      return true;
    }
    const rendered = renderedByKey.get(item.key);
    if (rendered === undefined) {
      return true;
    }
    const candidate = canonicalizeExifComparisonValue(item.key, item.value);
    if (candidate.length === 0) {
      return false;
    }
    return candidate !== rendered;
  });
}

/** 从 Localized<string> 按 BCP-47 同源回退、sourceLocale 或首个非空值提取可读文本。 */
export function pickLocalizedText(
  localized: Localized<string> | undefined,
  preferredLocale = 'zh-CN',
  sourceLocale?: string,
): string {
  return pickI18nLocalizedText(localized, preferredLocale, {
    sourceLocale,
    trim: true,
  });
}
