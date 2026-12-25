#!/usr/bin/env node
/**
 * 文档门禁（docs/ARCHITECTURE.md §8.4）。
 *
 * 八条都实现了：
 *   1. 所有 .md 里的相对链接都能解析到真实文件；
 *   2. AGENTS.md 里提到的路径真实存在；
 *   3. 每篇文档 frontmatter 的 sources 逐条存在（Windows 绝对路径与 `../` 开头的跨仓引用跳过，
 *      它们是开发机上的只读权威资料，见 ARCHITECTURE §5）；
 *   4. docs/README.md 由 frontmatter 生成：`--write-index` 重新生成，默认模式逐行比对防漂移；
 *   5. docs/ 是封闭域：只允许白名单子目录 + 三个根文件；
 *   6. ADR 与规格编号唯一且连续（ADR 看文件名，规格看 docs/specs/README.md §2 的登记表）；
 *   7. 仓库内没有符号链接（Windows 未开开发者模式时 symlink 检出为 0 字节，D-022）；
 *   8. AGENTS.md 里的 `pnpm <script>` 都存在于根 package.json，且写明的 Node / pnpm 版本与
 *      engines、packageManager、.node-version 一致；
 *   9. `pnpm check` 的链里不出现 `test:trigger`：触发测试要用真实智能体跑，不确定、花钱、
 *      慢，只能单列（skill-cli 规划清单 §5.1；本条在 ARCHITECTURE §8.4 的八条之外）。
 *
 * 用法：node scripts/check-agent-docs.mjs [--root <目录>] [--verbose] [--write-index]
 * 退出码：0 全绿；1 有违规；2 用法错误。
 */
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.turbo']);

/**
 * 只跳过 review-assets/<候选>/00-round-start/tracked-copy 这层证据快照副本：里面的
 * 相对链接指向快照自己的坐标系，不解析是预期。review-assets 下的报告、日志与清单
 * 仍按原规则检查（与 eslint / dependency-cruiser 的排除同批，W16 F1-02 修复批起）。
 */
function isSnapshotCopyDir(dir, name) {
  return (
    name === 'tracked-copy' &&
    path.basename(dir) === '00-round-start' &&
    path.basename(path.dirname(path.dirname(dir))) === 'review-assets'
  );
}

/**
 * 只读摘录（`*-excerpt.md`，位于 review-assets/<候选>/00-round-start/）：内容是
 * docs/ 某段的逐行抄录，链接沿用源文档的坐标系，只有在 docs/ 下才能解析。
 */
function isSnapshotExcerptFile(dir, name) {
  return (
    /-excerpt\.md$/.test(name) &&
    path.basename(dir) === '00-round-start' &&
    path.basename(path.dirname(path.dirname(dir))) === 'review-assets'
  );
}

/** §8.4 第 5 条：docs/ 封闭域。加一个子目录/根文件要先改这条规则（它本身就是门禁）。 */
const ALLOWED_DOC_DIRS = new Set([
  'adr',
  'architecture',
  'contributing',
  'dev',
  'records',
  'specs',
]);
const ALLOWED_DOC_ROOT_FILES = new Set(['README.md', 'ROADMAP.md', 'ARCHITECTURE.md']);

const DOCS_DIR = 'docs';
const DOC_INDEX_PATH = 'docs/README.md';

/** 文档地图的分组顺序（照 §8.1 目录树的顺序）；没列出的目录排最后、按名字排。 */
const DOC_GROUP_LABELS = new Map([
  ['specs', '规格（specs/）'],
  ['architecture', '架构（architecture/）'],
  ['adr', '决策记录（adr/）'],
  ['dev', '开发与发布（dev/）'],
  ['contributing', '贡献与评审（contributing/）'],
  ['records', '工作记录（records/）'],
]);

/** pnpm 自己的子命令，不是 package.json 里的脚本。 */
const PNPM_BUILTIN_COMMANDS = new Set([
  'add',
  'audit',
  'bin',
  'config',
  'create',
  'dedupe',
  'deploy',
  'dlx',
  'doctor',
  'env',
  'exec',
  'fetch',
  'i',
  'import',
  'init',
  'install',
  'install-test',
  'it',
  'licenses',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'patch',
  'prune',
  'publish',
  'rebuild',
  'remove',
  'rm',
  'root',
  'run',
  'server',
  'setup',
  'store',
  'un',
  'uninstall',
  'unlink',
  'up',
  'update',
  'upgrade',
  'why',
]);

function parseArgs(argv) {
  const options = { root: process.cwd(), verbose: false, writeIndex: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') {
      const value = argv[index + 1];
      if (value === undefined) {
        return { error: '--root 后面要跟一个目录。' };
      }
      options.root = path.resolve(value);
      index += 1;
    } else if (arg === '--verbose') {
      options.verbose = true;
    } else if (arg === '--write-index') {
      options.writeIndex = true;
    } else if (arg === '--help' || arg === '-h') {
      return { error: null, help: true };
    } else {
      return { error: `不认识的参数：${arg}` };
    }
  }
  return { options };
}

async function walkFiles(dir, filter) {
  const result = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name) || isSnapshotCopyDir(dir, entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await walkFiles(full, filter)));
    } else if (entry.isFile() && filter(full)) {
      result.push(full);
    }
  }
  return result;
}

/** 去掉围栏代码块（示例代码里的链接与命令不算正文）。 */
function stripFences(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      lines.push('');
      continue;
    }
    lines.push(inFence ? '' : line);
  }
  return lines.join('\n');
}

/** 再去掉行内代码，避免把示例里的假链接当成真链接。 */
function stripInlineCode(markdown) {
  return markdown.replace(/`[^`\n]*`/g, '');
}

function isExternalTarget(target) {
  return (
    target === '' ||
    target.startsWith('#') ||
    /^[a-z][a-z0-9+.-]*:/i.test(target) ||
    target.startsWith('//')
  );
}

const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');

/**
 * 仅对已被 .gitignore 忽略的本地历史审查归档目录 `apps/site-runtime/review-assets/`
 * 且当前磁盘缺失时放行；任何普通仓库路径或本地确实存在的 review-assets 均严格检查。
 */
function isGitignoredReviewAssetMissing(root, resolvedPath) {
  const rel = relative(root, resolvedPath);
  return (
    (rel === 'apps/site-runtime/review-assets' ||
      rel.startsWith('apps/site-runtime/review-assets/')) &&
    !existsSync(resolvedPath)
  );
}

const normalizeText = (text) => text.replace(/\r\n/g, '\n');

function unquote(value) {
  const trimmed = value.trim();
  const quoted =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")));
  return quoted ? trimmed.slice(1, -1).trim() : trimmed;
}

/**
 * 只解析本仓 frontmatter 实际用到的形状：
 * `key: 值`、`key:` 后面跟一串 `- 列表项`、以及 `key: [a, b]` 行内列表。
 * 返回 null 表示这篇文档没有 frontmatter。
 */
function parseFrontmatter(markdown) {
  const lines = markdown.split('\n');
  if (lines[0]?.trim() !== '---') {
    return null;
  }
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      end = index;
      break;
    }
  }
  if (end === -1) {
    return null;
  }

  const data = new Map();
  let currentKey = null;
  for (let index = 1; index < end; index += 1) {
    const line = lines[index];
    const item = line.match(/^\s*-\s+(.*)$/);
    if (item !== null && currentKey !== null && Array.isArray(data.get(currentKey))) {
      const value = unquote(item[1]);
      if (value !== '') {
        data.get(currentKey).push(value);
      }
      continue;
    }
    const pair = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (pair === null) {
      continue;
    }
    currentKey = pair[1];
    const value = pair[2].trim();
    if (value === '') {
      data.set(currentKey, []);
    } else if (value.startsWith('[') && value.endsWith(']')) {
      const items = value
        .slice(1, -1)
        .split(',')
        .map((part) => unquote(part))
        .filter((part) => part !== '');
      data.set(currentKey, items);
    } else {
      data.set(currentKey, unquote(value));
    }
  }
  return data;
}

async function readFrontmatter(file) {
  return parseFrontmatter(normalizeText(await readFile(file, 'utf8')));
}

function textValue(data, key) {
  const value = data?.get(key);
  return typeof value === 'string' && value !== '' ? value : null;
}

/** 仓外权威资料（ARCHITECTURE §5）用绝对路径或 `../` 开头书写，不在本仓可校验范围内。 */
function isExternalSource(source) {
  const first = source.split(/[\\/]/)[0];
  return (
    /^[A-Za-z]:[\\/]/.test(source) ||
    source.startsWith('\\\\') ||
    source.startsWith('/') ||
    first === '..'
  );
}

/** 规则 1：所有 .md 里的相对链接都能解析。 */
async function checkRelativeLinks(root) {
  const failures = [];
  const files = (await walkFiles(root, (file) => file.endsWith('.md'))).filter(
    (file) => !isSnapshotExcerptFile(path.dirname(file), path.basename(file)),
  );

  for (const file of files) {
    const markdown = stripInlineCode(stripFences(await readFile(file, 'utf8')));
    const regex = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?\s*(?:"[^"]*")?\s*\)/g;
    for (const match of markdown.matchAll(regex)) {
      const rawTarget = match[1];
      if (isExternalTarget(rawTarget)) {
        continue;
      }
      const target = rawTarget.split('#')[0]?.split('?')[0] ?? '';
      if (target === '') {
        continue;
      }
      const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
      if (!existsSync(resolved)) {
        if (isGitignoredReviewAssetMissing(root, resolved)) {
          continue;
        }
        failures.push(
          `${relative(root, file)} 里的链接 ${rawTarget} 指向不存在的 ${relative(root, resolved)}。`,
        );
      }
    }
  }
  return failures;
}

/** 规则 2：AGENTS.md 里提到的路径真实存在。 */
async function checkAgentMentions(root) {
  const agentsFile = path.join(root, 'AGENTS.md');
  if (!existsSync(agentsFile)) {
    return ['仓库根缺少 AGENTS.md，规则 2 无法执行。'];
  }

  const failures = [];
  const seen = new Set();
  const text = stripFences(await readFile(agentsFile, 'utf8'));

  const checkMention = (token) => {
    if (seen.has(token)) {
      return;
    }
    seen.add(token);
    // 命令、包名、通配符、URL、仓外绝对路径都不在这里校（仓外路径只存在于开发机）。
    if (
      /\s/.test(token) ||
      token.startsWith('@') ||
      /[*?<>|]/.test(token) ||
      /^[a-z][a-z0-9+.-]*:/i.test(token) ||
      /^[A-Za-z]:[\\/]/.test(token) ||
      token.startsWith('\\\\') ||
      token.startsWith('/')
    ) {
      return;
    }

    const candidates = token.includes('/')
      ? [path.join(root, token)]
      : [
          path.join(root, token),
          path.join(root, 'docs', token),
          path.join(root, 'docs', 'specs', token),
          path.join(root, 'docs', 'architecture', token),
          path.join(root, 'docs', 'dev', token),
        ];
    if (!candidates.some((candidate) => existsSync(candidate))) {
      failures.push(`AGENTS.md 提到的 ${token} 在仓库里不存在（根目录与 docs/ 下都找过）。`);
    }
  };

  // 反引号里的路径：本仓的书写习惯（docs/...、tests/...）。
  // 只认带 `/` 的：AGENTS.md §5 会用反引号写 `MODULES.md` 这类指向仓外只读资料的裸文件名，
  // 裸文件名不算「路径」，否则这条规则一上线就是红的。
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1].trim();
    if (token.includes('/')) {
      checkMention(token);
    }
  }

  // 正文里裸写的路径：只认带 `/` 且带扩展名的。裸写目录名、以及「同目录 MODULES.md」
  // 这类指向仓外资料的写法歧义太大，交给反引号那一轮去管。
  const barePath =
    /(?<![\w@:/.\-\\])(?:[\w.-]+\/)*[\w.-]+\.(?:md|json|yaml|yml|mdc|css|ts|tsx|mjs)\b/gi;
  for (const match of text.matchAll(barePath)) {
    if (match[0].includes('/')) {
      checkMention(match[0]);
    }
  }

  return failures;
}

/** 规则 3：frontmatter 的 sources 逐条存在。 */
async function checkDocSources(root) {
  const docsDir = path.join(root, DOCS_DIR);
  if (!existsSync(docsDir)) {
    return ['仓库根缺少 docs/ 目录，规则 3 无法执行。'];
  }

  const failures = [];
  const files = await walkFiles(docsDir, (file) => file.endsWith('.md'));
  for (const file of files) {
    const data = await readFrontmatter(file);
    if (data === null || !data.has('sources')) {
      continue;
    }
    const sources = data.get('sources');
    if (!Array.isArray(sources) || sources.length === 0) {
      failures.push(
        `${relative(root, file)} 的 frontmatter sources 必须是「每行一个 - 路径」的非空列表。`,
      );
      continue;
    }
    for (const source of sources) {
      const entry = String(source).trim();
      if (entry === '') {
        failures.push(`${relative(root, file)} 的 frontmatter sources 里有空项。`);
        continue;
      }
      if (isExternalSource(entry)) {
        continue;
      }
      const resolved = path.resolve(root, entry);
      if (!existsSync(resolved)) {
        if (isGitignoredReviewAssetMissing(root, resolved)) {
          continue;
        }
        failures.push(
          `${relative(root, file)} 的 frontmatter sources 里写了 ${entry}，但仓库里没有这个文件。`,
        );
      }
    }
  }
  return failures;
}

/** 规则 4 的数据源：docs/ 下除地图本身以外的全部 .md，题名/摘要优先取 frontmatter。 */
async function collectDocEntries(root) {
  const docsDir = path.join(root, DOCS_DIR);
  const indexFile = path.resolve(root, DOC_INDEX_PATH);
  const entries = [];
  for (const file of await walkFiles(docsDir, (item) => item.endsWith('.md'))) {
    if (path.resolve(file) === indexFile) {
      continue;
    }
    const markdown = normalizeText(await readFile(file, 'utf8'));
    const data = parseFrontmatter(markdown);
    const heading = markdown.match(/^#\s+(.+?)\s*$/m);
    entries.push({
      group: relative(docsDir, path.dirname(file)),
      file: relative(docsDir, file),
      title: textValue(data, 'title') ?? heading?.[1]?.trim() ?? path.basename(file, '.md'),
      summary: textValue(data, 'summary') ?? '',
    });
  }
  return entries;
}

async function buildDocIndex(root) {
  const entries = await collectDocEntries(root);
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.group === '' ? '' : entry.group.split('/')[0];
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }

  const unknown = [...groups.keys()]
    .filter((key) => key !== '' && !DOC_GROUP_LABELS.has(key))
    .sort((left, right) => left.localeCompare(right, 'en'));
  const order = ['', ...DOC_GROUP_LABELS.keys(), ...unknown];

  const lines = [
    '---',
    'title: 文档地图',
    'summary: docs/ 的唯一导航入口；按各篇 frontmatter 生成，不要手改',
    'status: living',
    '---',
    '',
    '# 文档地图',
    '',
    '> 本文件由 `node scripts/check-agent-docs.mjs --write-index` 生成，`pnpm docs:check` 会逐行比对防漂移。',
    '> 要改地图，先改对应篇目的 frontmatter `title` / `summary`，再重新生成；手改必然与内容脱节。',
    '> 收录范围是 `docs/**/*.md`（本文件除外）；没有 frontmatter 的篇目取文内一级标题。',
  ];
  for (const key of order) {
    const group = groups.get(key);
    if (group === undefined) {
      continue;
    }
    const label = key === '' ? '根目录' : (DOC_GROUP_LABELS.get(key) ?? `${key}/`);
    lines.push('', `## ${label}`, '');
    group.sort((left, right) => left.file.localeCompare(right.file, 'en'));
    for (const entry of group) {
      const suffix = entry.summary === '' ? '' : ` —— ${entry.summary}`;
      lines.push(`- [${entry.title}](${entry.file})${suffix}`);
    }
  }
  return { text: `${lines.join('\n')}\n`, count: entries.length };
}

function describeLine(value) {
  if (value === '（文件结束）') {
    return value;
  }
  if (value === '') {
    return '（空行）';
  }
  return value.length <= 120 ? value : `${value.slice(0, 120)}…`;
}

/** 规则 4：docs/README.md 必须与 frontmatter 生成结果一致。 */
async function checkDocIndex(root) {
  const docsDir = path.join(root, DOCS_DIR);
  if (!existsSync(docsDir)) {
    return ['仓库根缺少 docs/ 目录，规则 4 无法执行。'];
  }

  const { text: expected, count } = await buildDocIndex(root);
  const indexFile = path.join(root, DOC_INDEX_PATH);
  if (!existsSync(indexFile)) {
    return [
      `docs/README.md 不存在；它是 ${count} 篇文档的唯一导航入口，运行 node scripts/check-agent-docs.mjs --write-index 生成。`,
    ];
  }

  const actual = normalizeText(await readFile(indexFile, 'utf8'));
  if (actual === expected) {
    return [];
  }

  const expectedLines = expected.split('\n');
  const actualLines = actual.split('\n');
  let line = 0;
  while (
    line < expectedLines.length &&
    line < actualLines.length &&
    expectedLines[line] === actualLines[line]
  ) {
    line += 1;
  }
  const want = describeLine(expectedLines[line] ?? '（文件结束）');
  const got = describeLine(actualLines[line] ?? '（文件结束）');
  return [
    `docs/README.md 与 frontmatter 生成结果不一致：第 ${line + 1} 行应为「${want}」，实际是「${got}」。运行 node scripts/check-agent-docs.mjs --write-index 重新生成。`,
  ];
}

const padNumber = (number, width) => String(number).padStart(width, '0');
const specLabel = (number) => `G-${padNumber(number, 2)}`;

/** 规则 6：ADR 与规格编号唯一且连续。 */
async function checkDocNumbering(root) {
  const failures = [];

  const adrDir = path.join(root, 'docs', 'adr');
  const adrFiles = existsSync(adrDir)
    ? await walkFiles(adrDir, (file) => file.endsWith('.md'))
    : [];
  const adrByNumber = new Map();
  for (const file of adrFiles) {
    const match = path.basename(file).match(/^(\d{4})-.+\.md$/);
    if (match === null) {
      failures.push(`${relative(root, file)} 的文件名不是 NNNN-标题.md 形式，ADR 编号没法校验。`);
      continue;
    }
    const number = Number.parseInt(match[1], 10);
    const list = adrByNumber.get(number) ?? [];
    list.push(relative(root, file));
    adrByNumber.set(number, list);
  }
  for (const [number, files] of adrByNumber) {
    if (files.length > 1) {
      failures.push(
        `docs/adr/ 里的 ${files.join('、')} 编号重复（都是 ${padNumber(number, 4)}）。`,
      );
    }
  }
  const adrNumbers = [...adrByNumber.keys()].sort((left, right) => left - right);
  if (adrNumbers.length > 0) {
    const missing = [];
    for (let number = 1; number <= adrNumbers[adrNumbers.length - 1]; number += 1) {
      if (!adrByNumber.has(number)) {
        missing.push(padNumber(number, 4));
      }
    }
    if (missing.length > 0) {
      failures.push(
        `docs/adr/ 的 ADR 编号不连续：缺 ${missing.join('、')}（现有 ${adrNumbers.map((number) => padNumber(number, 4)).join('、')}）。`,
      );
    }
  }

  const specIndexFile = path.join(root, 'docs', 'specs', 'README.md');
  if (existsSync(specIndexFile)) {
    const text = normalizeText(await readFile(specIndexFile, 'utf8'));
    const counts = new Map();
    for (const line of text.split('\n')) {
      const match = line.match(/^\|\s*(G-\d{1,3})\s*\|/);
      if (match === null) {
        continue;
      }
      const number = Number.parseInt(match[1].slice(2), 10);
      counts.set(number, (counts.get(number) ?? 0) + 1);
    }
    if (counts.size === 0) {
      failures.push(
        'docs/specs/README.md 里没有解析到任何 G-NN 规格编号（登记表每行应写成 | G-NN | ...），规则 6 没法校验。',
      );
    }
    for (const [number, count] of counts) {
      if (count > 1) {
        failures.push(
          `docs/specs/README.md 里的规格编号 ${specLabel(number)} 出现了 ${count} 次。`,
        );
      }
    }
    const specNumbers = [...counts.keys()].sort((left, right) => left - right);
    if (specNumbers.length > 0) {
      const missing = [];
      for (let number = 1; number <= specNumbers[specNumbers.length - 1]; number += 1) {
        if (!counts.has(number)) {
          missing.push(specLabel(number));
        }
      }
      if (missing.length > 0) {
        failures.push(
          `docs/specs/README.md 的规格编号不连续：缺 ${missing.join('、')}（现有 ${specNumbers.map(specLabel).join('、')}）。`,
        );
      }
    }
  }

  return failures;
}

/** 规则 5：docs/ 是封闭域。 */
async function checkDocsShape(root) {
  const docsDir = path.join(root, 'docs');
  if (!existsSync(docsDir)) {
    return ['仓库根缺少 docs/ 目录。'];
  }

  const failures = [];
  const entries = await readdir(docsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!ALLOWED_DOC_DIRS.has(entry.name)) {
        failures.push(
          `docs/${entry.name}/ 不在白名单里（允许：${[...ALLOWED_DOC_DIRS].join('、')}）。`,
        );
      }
    } else if (entry.isFile() && !ALLOWED_DOC_ROOT_FILES.has(entry.name)) {
      failures.push(
        `docs/${entry.name} 是散落在 docs/ 根上的文件（只允许 ${[...ALLOWED_DOC_ROOT_FILES].join('、')}）。`,
      );
    }
  }
  return failures;
}

/** 规则 7：仓库内没有符号链接。 */
async function checkNoSymlinks(root) {
  const failures = [];

  async function walk(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name) || isSnapshotCopyDir(dir, entry.name)) {
        continue;
      }
      const full = path.join(dir, entry.name);
      const info = await lstat(full).catch(() => null);
      if (info === null) {
        continue;
      }
      if (entry.isSymbolicLink() || info.isSymbolicLink()) {
        failures.push(
          `${relative(root, full)} 是符号链接；Windows 上会检出成 0 字节，改用真实文件。`,
        );
        continue;
      }
      if (info.isDirectory()) {
        await walk(full);
      }
    }
  }

  await walk(root);
  return failures;
}

/** 规则 8：AGENTS.md 里的 pnpm 脚本存在，版本说法与配置一致。 */
async function checkScriptsAndVersions(root) {
  const agentsFile = path.join(root, 'AGENTS.md');
  const packageJsonFile = path.join(root, 'package.json');
  const failures = [];

  if (!existsSync(agentsFile)) {
    return ['仓库根缺少 AGENTS.md，规则 8 无法执行。'];
  }
  if (!existsSync(packageJsonFile)) {
    return ['仓库根缺少 package.json，规则 8 无法执行。'];
  }

  const agentsText = await readFile(agentsFile, 'utf8');
  const manifest = JSON.parse(await readFile(packageJsonFile, 'utf8'));
  const scripts = manifest?.scripts ?? {};

  for (const match of agentsText.matchAll(/\bpnpm\s+([a-z][\w:-]*)/gi)) {
    const command = match[1];
    if (PNPM_BUILTIN_COMMANDS.has(command) || command.startsWith('-')) {
      continue;
    }
    if (!(command in scripts)) {
      failures.push(`AGENTS.md 里写了 pnpm ${command}，但根 package.json 的 scripts 里没有这条。`);
    }
  }

  const nodeVersionFile = path.join(root, '.node-version');
  const nodeVersion = existsSync(nodeVersionFile)
    ? (await readFile(nodeVersionFile, 'utf8')).trim()
    : null;

  const nodeMentions = [...agentsText.matchAll(/\bNode\s+(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  for (const version of nodeMentions) {
    const range = String(manifest?.engines?.node ?? '');
    if (range !== '' && !versionInRange(version, range)) {
      failures.push(`AGENTS.md 说 Node ${version}，但 package.json 的 engines.node 是 ${range}。`);
    }
    if (nodeVersion !== null && nodeVersion !== version) {
      failures.push(`AGENTS.md 说 Node ${version}，但 .node-version 是 ${nodeVersion}。`);
    }
  }

  const pnpmMentions = [...agentsText.matchAll(/\bpnpm\s+(\d+\.\d+\.\d+)/g)].map((m) => m[1]);
  const packageManager = String(manifest?.packageManager ?? '');
  for (const version of pnpmMentions) {
    if (packageManager !== `pnpm@${version}`) {
      failures.push(
        `AGENTS.md 说 pnpm ${version}，但 package.json 的 packageManager 是 ${packageManager || '（未设置）'}。`,
      );
    }
  }

  if (nodeVersion !== null) {
    const range = String(manifest?.engines?.node ?? '');
    if (range !== '' && !versionInRange(nodeVersion, range)) {
      failures.push(`.node-version 是 ${nodeVersion}，但 engines.node 是 ${range}，两者不一致。`);
    }
  }

  return failures;
}

/** 只支持 `>=x.y.z <a.b.c` 这种本仓实际使用的写法。 */
function versionInRange(version, range) {
  const parts = version.split('.').map((part) => Number.parseInt(part, 10));
  const lower = range.match(/>=\s*(\d+\.\d+\.\d+)/);
  const upper = range.match(/<\s*(\d+\.\d+\.\d+)/);
  const compare = (a, b) => {
    for (let index = 0; index < 3; index += 1) {
      if ((a[index] ?? 0) !== (b[index] ?? 0)) {
        return (a[index] ?? 0) - (b[index] ?? 0);
      }
    }
    return 0;
  };
  if (lower) {
    const lowerParts = lower[1].split('.').map((part) => Number.parseInt(part, 10));
    if (compare(parts, lowerParts) < 0) {
      return false;
    }
  }
  if (upper) {
    const upperParts = upper[1].split('.').map((part) => Number.parseInt(part, 10));
    if (compare(parts, upperParts) >= 0) {
      return false;
    }
  }
  return true;
}

/** 规则 9：check 链不含 test:trigger（触发测试单列，规划清单 §5.1）。 */
async function checkCheckChainExcludesTrigger(root) {
  const packageJsonFile = path.join(root, 'package.json');
  if (!existsSync(packageJsonFile)) {
    return ['仓库根缺少 package.json，规则 9 无法执行。'];
  }
  const manifest = JSON.parse(await readFile(packageJsonFile, 'utf8'));
  const checkScript = String(manifest?.scripts?.check ?? '');
  if (/(^|[&&\s])test:trigger(?![\w:-])/u.test(checkScript)) {
    return [
      'pnpm check 的链里出现了 test:trigger：触发测试不确定、花钱、慢，只能单列跑（规划清单 §5.1），不许进 check。',
    ];
  }
  return [];
}

/**
 * 规则 10：skill-commands.md §9 的七组断言脚本全绿（Wave 13 S3 补齐的验收面）。
 * 脚本永远从本文件旁的 scripts/ 取（负例自测的样本仓只有 docs/ 树，没有实现源；
 * 七组断言读的也是脚本自身位置旁的 packages/）。
 */
async function checkSkillCommandsSpec(root) {
  const script = path.join(fileURLToPath(new URL('./check-skill-commands.mjs', import.meta.url)));
  if (!existsSync(script)) {
    return ['仓库根缺少 scripts/check-skill-commands.mjs，规则 10 无法执行。'];
  }
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(`"${process.execPath}" "${script}"`, {
    cwd: root,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) {
    const tail = String(result.stdout ?? result.stderr ?? '')
      .split('\n')
      .filter((line) => line.startsWith('✗') || line.includes('失败'))
      .slice(-10)
      .join('\n');
    return [`skill-commands §9 断言未过：\n${tail}`];
  }
  return [];
}

const RULES = [
  ['规则 1', '所有 .md 的相对链接可解析', checkRelativeLinks],
  ['规则 2', 'AGENTS.md 提到的路径都存在', checkAgentMentions],
  ['规则 3', 'frontmatter sources 逐条存在', checkDocSources],
  ['规则 4', 'docs/README.md 与 frontmatter 生成结果一致', checkDocIndex],
  ['规则 5', 'docs/ 只允许白名单子目录与根文件', checkDocsShape],
  ['规则 6', 'ADR 与规格编号唯一且连续', checkDocNumbering],
  ['规则 7', '仓库内没有符号链接', checkNoSymlinks],
  ['规则 8', 'AGENTS.md 的 pnpm 脚本与 Node/pnpm 版本一致', checkScriptsAndVersions],
  ['规则 9', 'check 链不含 test:trigger', checkCheckChainExcludesTrigger],
  ['规则 10', 'skill-commands.md §9 的七组断言全绿', checkSkillCommandsSpec],
];

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(
      '用法：node scripts/check-agent-docs.mjs [--root <目录>] [--verbose] [--write-index]',
    );
    console.log('  --write-index  按 frontmatter 重新生成 docs/README.md，再跑一遍检查。');
    return 0;
  }
  if (parsed.error ?? parsed.options === undefined) {
    console.error(`用法错误：${parsed.error}`);
    return 2;
  }

  const { root, verbose, writeIndex } = parsed.options;
  if (!existsSync(root)) {
    console.error(`用法错误：目录 ${root} 不存在。`);
    return 2;
  }

  if (writeIndex) {
    if (!existsSync(path.join(root, DOCS_DIR))) {
      console.error(`用法错误：目录 ${path.join(root, DOCS_DIR)} 不存在，没法生成文档地图。`);
      return 2;
    }
    const { text, count } = await buildDocIndex(root);
    await writeFile(path.join(root, DOC_INDEX_PATH), text, 'utf8');
    console.log(`已重新生成 docs/README.md（收录 ${count} 篇文档）。`);
  }

  let failed = 0;
  const allFailures = [];
  for (const [label, description, check] of RULES) {
    const failures = await check(root);
    if (failures.length === 0) {
      console.log(`✔ ${label}：${description}`);
    } else {
      failed += failures.length;
      allFailures.push(...failures.map((failure) => `${label}｜${failure}`));
    }
  }

  if (failed > 0) {
    console.error('');
    for (const failure of allFailures) {
      console.error(`✗ ${failure}`);
    }
    console.error('');
    console.error(`文档门禁失败：${failed} 处违规（共 ${RULES.length} 条规则已实现）。`);
    return 1;
  }

  if (verbose) {
    console.log('');
    console.log(`文档门禁全绿：${RULES.length} 条规则通过，root=${root}。`);
  }
  return 0;
}

const exitCode = await main();
process.exitCode = exitCode;
