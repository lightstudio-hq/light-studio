/**
 * `presetDigest` 的输入清单（docs/specs/template-contract.md §14 T-Q10）。
 *
 * 白名单是**行为契约**而不是优化：digest 里混进 `README.md` 或编辑器临时文件，用户改一行
 * 注释就会触发「预设被修改」告警。这里只放 `.json` / `.css` / `.svg` / `.woff2`，外加
 * `template.json` 的 `styles[]` 明确列出的样式文件（换成别的扩展名也仍然算样式）。
 *
 * 跳过的东西：`node_modules/`（永不进库）与任何点开头的条目（`.DS_Store`、`.gitkeep`）。
 * `assets/` 下的图片不进 digest——它们是用户可替换的素材，不是模板声明（§7.3）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { extname, resolve } from 'node:path';

import { toPosixPath } from './diagnostics.js';
import type { PresetFile, TemplateBundle } from './types.js';

/** 进 digest 的扩展名白名单（§14 T-Q10），全部小写。 */
const DIGEST_EXTENSIONS: ReadonlySet<string> = new Set(['.json', '.css', '.svg', '.woff2']);

/** 递归遍历时永远跳过的目录名。 */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules']);

/**
 * 收集进 `presetDigest` 的文件，按路径升序。
 *
 * 同步实现：返回值不是 Promise（packages.md §5.5 的签名如此），调用方不需要为了算一个
 * digest 把整条调用链改成异步。读取失败会直接抛出——`bundle` 是刚由 `loadTemplate`
 * 校验过的目录，此时读不到只能说明目录在两次调用之间被改掉了，静默跳过会让 digest 悄悄变短。
 */
export function collectPresetFiles(bundle: TemplateBundle): PresetFile[] {
  const root = bundle.dir;
  const included = new Set<string>();

  for (const style of bundle.manifest.styles) {
    included.add(toPosixPath(style));
  }
  if (bundle.rendererScript !== undefined) {
    included.add('renderer.mjs');
  }
  for (const relative of walk(root)) {
    if (DIGEST_EXTENSIONS.has(extname(relative).toLowerCase())) {
      included.add(relative);
    }
  }

  return [...included]
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((relative) => ({ path: relative, bytes: readFileSync(resolve(root, relative)) }));
}

/** 深度优先列出根目录下的所有文件（相对、POSIX、已排序）。 */
function walk(root: string): string[] {
  const found: string[] = [];

  const visit = (current: string, prefix: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) {
        continue;
      }
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        visit(resolve(current, entry.name), relative);
        continue;
      }
      if (entry.isFile()) {
        found.push(relative);
      }
    }
  };

  visit(root, '');
  return found.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}
