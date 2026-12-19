import { pickText, uiLanguage, type Locale } from '../app/messages.js';

const UNKNOWN_COMMIT_SUMMARY: Readonly<Record<Locale, string>> = {
  'zh-CN': '更新了项目内容',
  'zh-TW': '更新了專案內容',
  en: 'Updated project content',
  ja: 'プロジェクト内容を更新しました',
};

/**
 * 将提交摘要清洗为干净的自然语言记录：去掉前导短哈希、常规提交前缀、原始 CLI 命令、
 * 26 位内部编号（ULID）以及仓库内部路径碎片。
 */
export function formatCommitSummary(
  raw: string,
  fallback: string = pickText(UNKNOWN_COMMIT_SUMMARY, uiLanguage()),
): string {
  const cleaned = raw
    .trim()
    .replace(/^[0-9a-f]{7,40}\s*(?:[-:·|]\s*)?/iu, '')
    .replace(/\s*(?:[·|]\s*|\()[0-9a-f]{7,40}\)?$/iu, '')
    .replace(
      /^(?:feat|fix|chore|docs|refactor|style|test|import|migrate|publish|check)(?:\([^)]*\))?[:：]\s*/iu,
      '',
    )
    .replace(
      /^(?:pnpm\s+|npx\s+)?psb\s+[a-z0-9-]+(?:\s+--?[a-z0-9-]+(?:\s+\S+)?)*\s*(?:[:：]\s*)?/iu,
      '',
    )
    .replace(
      /\bcontent\/(?:pages|works|assets|collections)\/[0-9A-HJKMNP-TV-Z]{26}(?:\.(?:md|json))?\b/gu,
      '',
    )
    .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/gu, '')
    .replace(/^[:：·-]\s*/u, '')
    .replace(/\s{2,}/gu, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}
