/**
 * D-8 回归测试：Studio UI / UI-Kit / UI-Tokens CSS 自定义属性完整性守卫。
 *
 * 1. 验证 `.imp-drop-emblem` 不再引用未定义的 `var(--surface-raised)`，而是使用已定义的
 *    `var(--psb-surface-raised, var(--surface-highest))`；
 * 2. 扫描全量 Studio UI / UI-Kit / UI-Tokens 样式表，禁止出现无回退值的未定义 `var(--...)`
 *    引用（运行时内联变量如存在可显式登记在 `RUNTIME_INLINE_VARS` 白名单中）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../');

const CSS_SCAN_ROOTS = [
  'apps/studio/src/ui',
  'packages/ui-kit/src',
  'packages/ui-tokens/src',
] as const;

/** 由运行期 DOM style 属性注入、未必在静态 CSS 中声明的自定义属性白名单。 */
const RUNTIME_INLINE_VARS = new Set<string>([]);

function collectCssFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) {
    return out;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectCssFiles(full, out);
    } else if (entry.isFile() && full.endsWith('.css')) {
      out.push(full);
    }
  }
  return out;
}

function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '');
}

describe('D-8: CSS custom property integrity', () => {
  it('.imp-drop-emblem uses var(--psb-surface-raised, var(--surface-highest)) instead of undefined var(--surface-raised)', () => {
    const protoCss = stripCssComments(
      fs.readFileSync(
        path.join(REPO_ROOT, 'apps/studio/src/ui/styles/prototype-theme.css'),
        'utf8',
      ),
    );
    const match = /\.imp-drop-emblem\s*\{([^}]*)\}/u.exec(protoCss);
    expect(match).not.toBeNull();
    const body = match?.[1] ?? '';
    expect(body).not.toContain('var(--surface-raised)');
    expect(body).toContain('background: var(--psb-surface-raised, var(--surface-highest));');
  });

  it('all Studio UI, ui-kit, and ui-tokens stylesheets have zero undefined fallback-less var(--...) references', () => {
    const files = CSS_SCAN_ROOTS.flatMap((rel) => collectCssFiles(path.join(REPO_ROOT, rel)));
    expect(files.length).toBeGreaterThan(0);

    const defined = new Set<string>(RUNTIME_INLINE_VARS);
    const strippedByFile = files.map((file) => ({
      file,
      rel: path.relative(REPO_ROOT, file).replaceAll('\\', '/'),
      css: stripCssComments(fs.readFileSync(file, 'utf8')),
    }));

    for (const entry of strippedByFile) {
      for (const match of entry.css.matchAll(/(?<![a-zA-Z0-9_-])(--[a-zA-Z0-9_-]+)\s*:/gu)) {
        const name = match[1];
        if (name !== undefined) {
          defined.add(name);
        }
      }
    }

    const undefinedRefs: string[] = [];
    for (const entry of strippedByFile) {
      for (const match of entry.css.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/gu)) {
        const name = match[1];
        if (name !== undefined && !defined.has(name)) {
          undefinedRefs.push(`${entry.rel}: var(${name})`);
        }
      }
    }

    expect(undefinedRefs).toEqual([]);
  });
});
