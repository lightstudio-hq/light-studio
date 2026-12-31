/**
 * `@psb/ui-kit` 共享日期时间、字节体积与像素尺寸格式化工具（V2-08，零外部依赖）。
 *
 * - 全站日期时间统一按本地时区输出 `YYYY-MM-DD HH:mm`（可选 `seconds: true` → `YYYY-MM-DD HH:mm:ss`）
 *   或纯日期 `YYYY-MM-DD`，杜绝裸 UTC `T...Z`、斜杠、点号或中文月日混排。
 * - 文件体积统一单空格 + 规范单位（`0 B`、`480 B`、`12.5 KB`、`1.2 MB`、`2.4 GB`），`>= 1024 B` 恒保留 1 位小数。
 * - 像素尺寸统一带空格乘号 `W × H`（`\u00D7`），便于搭配 `font-variant-numeric: tabular-nums` 纵列对齐。
 */

export type DateFormatInput = string | number | Date | null | undefined;

export interface FormatDateTimeOptions {
  readonly seconds?: boolean;
}

const DATE_ONLY_PATTERN = /^(\d{4})([:\-/.])(\d{1,2})\2(\d{1,2})$/u;
const LOCAL_DATETIME_PATTERN =
  /^(\d{4})([:\-/.])(\d{1,2})\2(\d{1,2})[Tt ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/u;
const ISO_TZ_DATETIME_PATTERN =
  /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|([+-])(\d{2}):?(\d{2}))$/iu;
const ENGLISH_MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const ENGLISH_MONTH_TOKEN =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DAY_MONTH_YEAR_PATTERN = new RegExp(
  `\\b(\\d{1,2})\\s+(${ENGLISH_MONTH_TOKEN})[\\s,]+(\\d{4})\\b`,
  'iu',
);
const MONTH_DAY_YEAR_PATTERN = new RegExp(
  `\\b(${ENGLISH_MONTH_TOKEN})[\\s,]+(\\d{1,2})(?:st|nd|rd|th)?[\\s,]+(\\d{4})\\b`,
  'iu',
);
const YEAR_MONTH_DAY_PATTERN = new RegExp(
  `\\b(\\d{4})[\\s\\-/]+(${ENGLISH_MONTH_TOKEN})[\\s\\-/]+(\\d{1,2})\\b`,
  'iu',
);

function resolveEnglishMonthNumber(token: string): number | undefined {
  return ENGLISH_MONTH_INDEX[token.slice(0, 3).toLowerCase()];
}

function hasValidEnglishMonthCalendarDate(text: string): boolean {
  const dmy = DAY_MONTH_YEAR_PATTERN.exec(text);
  if (dmy !== null) {
    const month = resolveEnglishMonthNumber(dmy[2]!);
    return month !== undefined && isValidCalendarParts(Number(dmy[3]), month, Number(dmy[1]));
  }
  const mdy = MONTH_DAY_YEAR_PATTERN.exec(text);
  if (mdy !== null) {
    const month = resolveEnglishMonthNumber(mdy[1]!);
    return month !== undefined && isValidCalendarParts(Number(mdy[3]), month, Number(mdy[2]));
  }
  const ymd = YEAR_MONTH_DAY_PATTERN.exec(text);
  if (ymd !== null) {
    const month = resolveEnglishMonthNumber(ymd[2]!);
    return month !== undefined && isValidCalendarParts(Number(ymd[1]), month, Number(ymd[3]));
  }
  return false;
}

function isValidCalendarParts(
  year: number,
  month: number,
  day: number,
  hours = 0,
  minutes = 0,
  seconds = 0,
): boolean {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return false;
  }
  const check = new Date(Date.UTC(2000, month - 1, day));
  check.setUTCFullYear(year, month - 1, day);
  return (
    Number.isFinite(check.getTime()) &&
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function buildValidatedLocalDate(
  year: number,
  month: number,
  day: number,
  hours = 0,
  minutes = 0,
  seconds = 0,
): Date | null {
  if (!isValidCalendarParts(year, month, day, hours, minutes, seconds)) {
    return null;
  }
  // year >= 100 直接按目标年份构造，避免借道 2000 年在欧美/澳洲夏令时跳变日（如 2000-04-02 02:30）误把其它年份有效时间顺延并判空；
  // 0..99 年先锚定至正午 12:00（全球无夏令时切换）再设目标年月日与时分秒，绕开 JS 的 1900 年映射。
  const date =
    year >= 100
      ? new Date(year, month - 1, day, hours, minutes, seconds, 0)
      : (() => {
          const d = new Date(0);
          d.setHours(12, 0, 0, 0);
          d.setFullYear(year, month - 1, day);
          d.setHours(hours, minutes, seconds, 0);
          return d;
        })();
  if (
    !Number.isFinite(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hours ||
    date.getMinutes() !== minutes ||
    date.getSeconds() !== seconds
  ) {
    return null;
  }
  return date;
}

function parseDateInput(input: DateFormatInput): Date | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (input instanceof Date) {
    return Number.isFinite(input.getTime()) ? input : null;
  }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return null;
    }
    const date = new Date(input);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // 纯日历日期（含 YYYY-MM-DD / YYYY/M/D / YYYY.MM.DD / EXIF YYYY:MM:DD）：按本地零点解析，避免西部时区被 UTC 零点倒推一天。
  const dateOnlyMatch = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnlyMatch !== null) {
    return buildValidatedLocalDate(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[3]),
      Number(dateOnlyMatch[4]),
    );
  }

  // 无时区后缀的本地日期时间或 EXIF 时间戳（如 `2026:11:06 01:56:00`、`2026-11-06 01:56`）。
  const localMatch = LOCAL_DATETIME_PATTERN.exec(trimmed);
  if (localMatch !== null) {
    return buildValidatedLocalDate(
      Number(localMatch[1]),
      Number(localMatch[3]),
      Number(localMatch[4]),
      Number(localMatch[5]),
      Number(localMatch[6]),
      localMatch[7] === undefined ? 0 : Number(localMatch[7]),
    );
  }

  // 带时区偏移（`Z` / `±HH:MM`）的 ISO 日期时间：先做严格公历校验，防止 V8 将 `2026-02-30T10:00:00Z` 静默顺延至 3 月 2 日。
  const isoTzMatch = ISO_TZ_DATETIME_PATTERN.exec(trimmed);
  if (isoTzMatch !== null) {
    const year = Number(isoTzMatch[1]);
    const month = Number(isoTzMatch[2]);
    const day = Number(isoTzMatch[3]);
    const hours = Number(isoTzMatch[4]);
    const minutes = Number(isoTzMatch[5]);
    const seconds = isoTzMatch[6] === undefined ? 0 : Number(isoTzMatch[6]);
    if (!isValidCalendarParts(year, month, day, hours, minutes, seconds)) {
      return null;
    }
    if (isoTzMatch[10] !== undefined && isoTzMatch[11] !== undefined) {
      const tzHours = Number(isoTzMatch[10]);
      const tzMinutes = Number(isoTzMatch[11]);
      if (tzHours > 23 || tzMinutes > 59) {
        return null;
      }
    }
    const frac = isoTzMatch[7] !== undefined ? `.${isoTzMatch[7]}` : '';
    const tzNormalized =
      isoTzMatch[8]!.toUpperCase() === 'Z'
        ? 'Z'
        : `${isoTzMatch[9]!}${isoTzMatch[10]!}:${isoTzMatch[11]!}`;
    const normalizedIso = `${pad4(year)}-${pad2(month)}-${pad2(day)}T${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${frac}${tzNormalized}`;
    const parsedIso = new Date(normalizedIso);
    return Number.isFinite(parsedIso.getTime()) ? parsedIso : null;
  }

  // 仅对包含完整 4 位年份与合法英文月份（缩写或全称）的 RFC-2822 / Date.toString 格式回退原生解析，
  // 拦截 `"1"` / `"2026"` / `"hello 2026"` 与缺年或非法公历（如 `"Feb 30"`）触发的 V8 静默顺延。
  if (!hasValidEnglishMonthCalendarDate(trimmed)) {
    return null;
  }
  const parsed = new Date(trimmed);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function pad4(value: number): string {
  if (value < 0) {
    return `-${String(Math.abs(value)).padStart(4, '0')}`;
  }
  return String(value).padStart(4, '0');
}

/** 格式化为本地时区 `YYYY-MM-DD HH:mm`（`seconds: true` 时输出 `YYYY-MM-DD HH:mm:ss`）；无效输入返回空串。 */
export function formatDateTime(input: DateFormatInput, options?: FormatDateTimeOptions): string {
  const date = parseDateInput(input);
  if (date === null) {
    return '';
  }
  const datePart = `${pad4(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  const timePart =
    options?.seconds === true
      ? `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
      : `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return `${datePart} ${timePart}`;
}

/** 格式化为本地时区纯日期 `YYYY-MM-DD`；无效输入返回空串。 */
export function formatDate(input: DateFormatInput): string {
  const date = parseDateInput(input);
  if (date === null) {
    return '';
  }
  return `${pad4(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

const BYTE_UNITS = ['KB', 'MB', 'GB', 'TB'] as const;

/** 格式化文件字节数：`0 B`、`480 B`、`12.5 KB`、`1.2 MB`、`2.4 GB`（单空格，`>= 1024 B` 恒 1 位小数）。 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${String(Math.floor(bytes))} B`;
  }
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (Number(value.toFixed(1)) >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${BYTE_UNITS[unitIndex] ?? 'TB'}`;
}

/** 格式化像素尺寸：恒输出带空格乘号 `W × H`（如 `1280 × 800`）；宽高无效或非正时返回空串。 */
export function formatDimensions(
  width: number | null | undefined,
  height: number | null | undefined,
): string {
  if (
    width === null ||
    width === undefined ||
    height === null ||
    height === undefined ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return '';
  }
  const roundedWidth = Math.round(width);
  const roundedHeight = Math.round(height);
  if (roundedWidth <= 0 || roundedHeight <= 0) {
    return '';
  }
  return `${String(roundedWidth)} \u00D7 ${String(roundedHeight)}`;
}
