import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Collection, ProjectV2, Work } from '@psb/core-schema';

import { writeTextAtomic } from './atomic.js';
import { readFrontMatter, readFrontMatterBody, writeFrontMatter } from './frontmatter.js';
import type { Project } from './project.js';
import type {
  TasteProfile,
  TasteSpacingPreference,
  TasteTonePreference,
  TasteVoicePreference,
  TasteWatermarkPreference,
} from './types.js';

export const MAX_TASTE_FILE_BYTES = 4096;
export const TASTE_FILE_RELATIVE_PATH = '.studio/TASTE.md';

const SPACING_VALUES: readonly TasteSpacingPreference[] = ['airy', 'dense', 'spacious'];
const TONE_VALUES: readonly TasteTonePreference[] = ['carbon', 'warm-slate', 'paper'];
const VOICE_VALUES: readonly TasteVoicePreference[] = ['restraint', 'narrative', 'minimal'];
const WATERMARK_VALUES: readonly TasteWatermarkPreference[] = ['none', 'corner', 'footer'];

export function tasteProfileFilePath(root: string): string {
  return join(root, '.studio', 'TASTE.md');
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function normalizeRules(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      return null;
    }
    const trimmed = item.trim();
    if (trimmed !== '') {
      out.push(trimmed);
    }
  }
  return out;
}

function normalizePreferredFamilies(raw: unknown): string[] | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized = normalizeRules(raw);
  if (normalized === null) {
    return null;
  }
  return normalized.length > 0 ? normalized : undefined;
}

export interface TasteProfileNormalizedInput {
  readonly spacing: TasteSpacingPreference;
  readonly tone: TasteTonePreference;
  readonly voice: TasteVoicePreference;
  readonly watermark: TasteWatermarkPreference;
  readonly rules: readonly string[];
  readonly notes?: string;
  readonly preferredFamilies?: readonly string[];
  readonly source?: 'heuristic' | 'manual';
}

export function validateTasteProfileInput(
  raw: unknown,
):
  | { readonly ok: true; readonly data: TasteProfileNormalizedInput }
  | { readonly ok: false; readonly detail: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, detail: '站风偏好载荷必须是对象' };
  }
  const record = raw as Record<string, unknown>;
  if (!isOneOf(record['spacing'], SPACING_VALUES)) {
    return { ok: false, detail: `spacing 必须是 ${SPACING_VALUES.join(' | ')}` };
  }
  if (!isOneOf(record['tone'], TONE_VALUES)) {
    return { ok: false, detail: `tone 必须是 ${TONE_VALUES.join(' | ')}` };
  }
  if (!isOneOf(record['voice'], VOICE_VALUES)) {
    return { ok: false, detail: `voice 必须是 ${VOICE_VALUES.join(' | ')}` };
  }
  if (!isOneOf(record['watermark'], WATERMARK_VALUES)) {
    return { ok: false, detail: `watermark 必须是 ${WATERMARK_VALUES.join(' | ')}` };
  }
  const rules = record['rules'] === undefined ? [] : normalizeRules(record['rules']);
  if (rules === null) {
    return { ok: false, detail: 'rules 必须是字符串数组' };
  }
  if (rules.length > 20) {
    return { ok: false, detail: 'rules 最多允许 20 条规则' };
  }
  if (record['notes'] !== undefined && typeof record['notes'] !== 'string') {
    return { ok: false, detail: 'notes 必须是字符串' };
  }
  const notesRaw = typeof record['notes'] === 'string' ? record['notes'].trim() : undefined;
  const preferredFamilies = normalizePreferredFamilies(record['preferredFamilies']);
  if (preferredFamilies === null) {
    return { ok: false, detail: 'preferredFamilies 必须是字符串数组' };
  }
  let source: 'heuristic' | 'manual' | undefined;
  if (record['source'] !== undefined) {
    if (record['source'] !== 'heuristic' && record['source'] !== 'manual') {
      return { ok: false, detail: 'source 必须是 heuristic | manual' };
    }
    source = record['source'];
  }

  return {
    ok: true,
    data: {
      spacing: record['spacing'],
      tone: record['tone'],
      voice: record['voice'],
      watermark: record['watermark'],
      rules,
      ...(notesRaw !== undefined && notesRaw.length > 0 ? { notes: notesRaw } : {}),
      ...(preferredFamilies === undefined ? {} : { preferredFamilies }),
      ...(source === undefined ? {} : { source }),
    },
  };
}

export function parseTasteProfileMarkdown(text: string): TasteProfile | null {
  if (Buffer.byteLength(text, 'utf8') > MAX_TASTE_FILE_BYTES) {
    return null;
  }
  const front = readFrontMatter(text);
  if (typeof front !== 'object' || front === null || Array.isArray(front)) {
    return null;
  }
  const record = front as Record<string, unknown>;
  if (record['version'] !== 1) {
    return null;
  }
  const validated = validateTasteProfileInput(record);
  if (!validated.ok) {
    return null;
  }
  const updatedAt =
    typeof record['updatedAt'] === 'string' && record['updatedAt'].trim().length > 0
      ? record['updatedAt'].trim()
      : new Date(0).toISOString();
  const bodyNotes = readFrontMatterBody(text).trim();
  const notes = validated.data.notes ?? (bodyNotes.length > 0 ? bodyNotes : undefined);

  return {
    version: 1,
    spacing: validated.data.spacing,
    tone: validated.data.tone,
    voice: validated.data.voice,
    watermark: validated.data.watermark,
    rules: validated.data.rules,
    ...(notes === undefined ? {} : { notes }),
    ...(validated.data.preferredFamilies === undefined
      ? {}
      : { preferredFamilies: validated.data.preferredFamilies }),
    updatedAt,
    ...(validated.data.source === undefined ? {} : { source: validated.data.source }),
  };
}

export function serializeTasteProfileMarkdown(profile: TasteProfile): string {
  const frontmatter: Record<string, unknown> = {
    version: 1,
    spacing: profile.spacing,
    tone: profile.tone,
    voice: profile.voice,
    watermark: profile.watermark,
    rules: [...profile.rules],
    ...(profile.preferredFamilies === undefined
      ? {}
      : { preferredFamilies: [...profile.preferredFamilies] }),
    updatedAt: profile.updatedAt,
    ...(profile.source === undefined ? {} : { source: profile.source }),
  };
  const body =
    profile.notes !== undefined && profile.notes.trim().length > 0
      ? `${profile.notes.trim()}\n`
      : '';
  return writeFrontMatter(frontmatter, body);
}

export async function readTasteProfileOutcome(
  root: string,
): Promise<
  | { readonly ok: true; readonly profile: TasteProfile | null }
  | { readonly ok: false; readonly reason: 'invalid' | 'too-large' | 'io'; readonly detail: string }
> {
  const filePath = tasteProfileFilePath(root);
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ok: true, profile: null };
    }
    return {
      ok: false,
      reason: 'io',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_TASTE_FILE_BYTES) {
    return {
      ok: false,
      reason: 'too-large',
      detail: `.studio/TASTE.md 大小 ${bytes} 字节超过 ${MAX_TASTE_FILE_BYTES} 字节上限`,
    };
  }
  const parsed = parseTasteProfileMarkdown(text);
  if (parsed === null) {
    return {
      ok: false,
      reason: 'invalid',
      detail: '.studio/TASTE.md frontmatter 格式或字段不合法',
    };
  }
  return { ok: true, profile: parsed };
}

export async function readTasteProfile(root: string): Promise<TasteProfile | null> {
  const outcome = await readTasteProfileOutcome(root);
  return outcome.ok ? outcome.profile : null;
}

export async function writeTasteProfile(
  root: string,
  rawInput: unknown,
  now: () => Date = () => new Date(),
): Promise<
  | { readonly ok: true; readonly profile: TasteProfile; readonly bytes: number }
  | { readonly ok: false; readonly reason: 'invalid' | 'too-large' | 'io'; readonly detail: string }
> {
  const validated = validateTasteProfileInput(rawInput);
  if (!validated.ok) {
    return { ok: false, reason: 'invalid', detail: validated.detail };
  }

  const profile: TasteProfile = {
    version: 1,
    spacing: validated.data.spacing,
    tone: validated.data.tone,
    voice: validated.data.voice,
    watermark: validated.data.watermark,
    rules: validated.data.rules,
    ...(validated.data.notes === undefined ? {} : { notes: validated.data.notes }),
    ...(validated.data.preferredFamilies === undefined
      ? {}
      : { preferredFamilies: validated.data.preferredFamilies }),
    updatedAt: now().toISOString(),
    source: validated.data.source ?? 'manual',
  };

  const markdown = serializeTasteProfileMarkdown(profile);
  const bytes = Buffer.byteLength(markdown, 'utf8');
  if (bytes > MAX_TASTE_FILE_BYTES) {
    return {
      ok: false,
      reason: 'too-large',
      detail: `序列化后的 .studio/TASTE.md 为 ${bytes} 字节，超出 ${MAX_TASTE_FILE_BYTES} 字节上限`,
    };
  }

  try {
    await writeTextAtomic(tasteProfileFilePath(root), markdown);
  } catch (error) {
    return {
      ok: false,
      reason: 'io',
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  return { ok: true, profile, bytes };
}

export interface HeuristicTasteInput {
  readonly project?: ProjectV2 | Project | null;
  readonly works?: readonly Work[];
  readonly collections?: readonly Collection[];
  readonly now?: () => Date;
}

/**
 * 确定性启发式站风草稿生成器（零 LLM 调用）。
 * 根据当前站点的主题色盘、比例、版权保护与作品文案长度生成稳定的 `TasteProfile` 初始草稿。
 */
export function buildHeuristicTasteProfile(input: HeuristicTasteInput = {}): TasteProfile {
  const project = input.project ?? null;
  const works = input.works ?? [];
  const collections = input.collections ?? [];

  const theme = project !== null && 'theme' in project.site ? project.site.theme : undefined;
  const palette = theme?.palette;
  let tone: TasteTonePreference = 'carbon';
  if (palette === 'paper' || palette === 'pure') {
    tone = 'paper';
  } else if (palette === 'cinema') {
    tone = 'warm-slate';
  }

  let spacing: TasteSpacingPreference = 'airy';
  if (theme?.scalePreset === 'display') {
    spacing = 'spacious';
  } else if (theme?.scalePreset === 'compact') {
    spacing = 'dense';
  }

  const mp =
    project !== null && 'mediaProtection' in project.settings
      ? project.settings.mediaProtection
      : undefined;
  let watermark: TasteWatermarkPreference = 'none';
  if (mp?.exifFrame?.enabled === true) {
    watermark = 'footer';
  } else if (mp?.watermark?.enabled === true) {
    watermark = 'corner';
  }

  let totalTextLen = 0;
  let maxTextLen = 0;
  for (const work of works) {
    for (const text of Object.values(work.text)) {
      if (typeof text !== 'string') {
        continue;
      }
      const len = text.trim().length;
      totalTextLen += len;
      if (len > maxTextLen) {
        maxTextLen = len;
      }
    }
  }
  let voice: TasteVoicePreference = 'restraint';
  if (works.length > 0 && totalTextLen === 0) {
    voice = 'minimal';
  } else if (maxTextLen > 120) {
    voice = 'narrative';
  }

  const styleFamilyId =
    project !== null && 'styleFamily' in project.site ? project.site.styleFamily?.id : undefined;
  const preferredFamilies = styleFamilyId !== undefined ? [styleFamilyId] : ['swiss-editorial'];

  const rules: string[] = [
    '不编造未记录的拍摄地点、日期或相机参数',
    '单页保持主次节奏与一致的暗房/纸面基调',
  ];
  if (watermark !== 'none') {
    rules.push('保留现有派生图水印与参数底框保护策略');
  }
  if ((project?.site.locales.length ?? 0) > 1) {
    rules.push('多语站点需同步补齐各语言页面标题与作品说明');
  }
  if (collections.length > 0) {
    rules.push('组照与合集优先按专题叙事与画幅方向编排');
  }

  return {
    version: 1,
    spacing,
    tone,
    voice,
    watermark,
    rules,
    preferredFamilies,
    updatedAt: (input.now ?? (() => new Date()))().toISOString(),
    source: 'heuristic',
  };
}
