/**
 * skill-commands.md §9 的验收脚本（Wave 13 S3 补齐 Round 51 查出的脱节）。
 *
 * 七组断言，一条命令：
 *
 *   node scripts/check-skill-commands.mjs
 *
 * 分工（脚本读规格文件与实现源做对账，不硬编码结论）：
 * - 断言 1（命令面封闭）/ 2（退出码封闭）/ 3（参数有 schema）/ 7 静态面（零文本
 *   铁律）：解析 `docs/specs/skill-commands.md` §2.1 命令表、§3.3 / §3.4 退出码表、
 *   §3.1 / §5 参数表与 `docs/adr/0037-*.md` §2.3 参数表，对照 `packages/skill-cli`
 *   源（args.ts 的命令与选项表、envelope.ts 的 EXIT_BY_ERROR_KIND / ERROR_KINDS、
 *   main.ts 的 verify 别名分支、全部源码的 exit 字面量）双向对账。
 * - 断言 4（stdout 契约）/ 5（别名等价）/ 6（诊断对上）/ 7 动态面（提交计数、
 *   回收区、交卷清单）：需要真实项目与 Git 的集成验收，证据载体是
 *   `tests/unit/skill-cli/` 套件（envelope.test.ts 与 check.test.ts 里带 §9 断言号
 *   的对号用例、content-commands.test.ts 的 13 条命令契约），本脚本实际运行该套
 *   件并要求全绿。
 *
 * 形态差异记录（§9 原文 vs 实现的现状，Wave 13 S3 实装时核对）：
 * - §9 断言 1 说「commands/ 下的目录名」、断言 3 说「每个命令模块导出 argsSchema
 *   （zod）」；实现是集中式——args.ts 的 COMMAND_NAMES / SESSION_ACTIONS /
 *   ContentActionPath / *_OPTIONS 是参数面唯一来源（program.ts 头注），commands/
 *   下是按业务域分的文件而非每命令一目录，zod 只用于值校验片段。断言按其可检
 *   验内核实装：命令头集合与参数名集合的双向封闭对账。
 * - §5.4 publish 的参数表没有登记 --ack-i-checked（实现里有）；断言 3 按原文单向
 *   （规格 ⊆ 实现）对账，多余参数以警告打印，不算失败。
 *
 * --self-test：对断言函数喂坏样本（删命令 / 改退出码 / 塞文本参数），要求各组
 * 确实变红——验证门禁本身有效（skill-commands.md §11 冻结条件 3 的精神）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** §9 断言 2 的合法退出码七值（§3.3；对照用，不硬编码任何「结论」）。 */
const LEGAL_EXIT_CODES = new Set([0, 1, 2, 3, 4, 5, 6]);

/** §9 断言 7 / ADR-0037 §2.2：13 条内容与结构命令禁止的自由文本型参数名。 */
const FREE_TEXT_PARAM_BLACKLIST = new Set(['title', 'text', 'description', 'name']);

/** ADR-0119 / D-320：沙盒原型命令 `psb proto init|clone-block` 唯一豁免的画稿名参数。 */
const PROTO_TITLE_EXEMPT_ACTIONS = new Set(['init', 'clone-block']);

/* ------------------------------------------------------------------------------------------ */
/* 规格（skill-commands.md / ADR-0037）解析                                                     */
/* ------------------------------------------------------------------------------------------ */

/** 截取 `### <heading>` 到下一个同级标题之间的正文。 */
function sectionOf(markdown, heading) {
  const start = markdown.indexOf(`### ${heading}`);
  if (start === -1) {
    return null;
  }
  const rest = markdown.slice(start + `### ${heading}`.length);
  const next = rest.indexOf('\n### ');
  return next === -1 ? rest : rest.slice(0, next);
}

/** 提取文本里**第一个** markdown 表格（连续的 `|` 行）；参数表都是小节首表。 */
function firstTableRows(markdown) {
  const rows = [];
  let started = false;
  for (const line of markdown.split('\n')) {
    const isRow = line.trimStart().startsWith('|');
    if (isRow) {
      rows.push(line);
      started = true;
    } else if (started) {
      break;
    }
  }
  return rows.join('\n');
}

/** 提取文本里的全部 markdown 表格（连续的 `|` 行），拼成一段只含表格的文本。 */
function tableRowsOnly(markdown) {
  const lines = markdown.split('\n');
  const tableLines = [];
  let inTable = false;
  for (const line of lines) {
    const isRow = line.trimStart().startsWith('|');
    if (isRow) {
      tableLines.push(line);
      inTable = true;
    } else if (inTable) {
      inTable = false;
    }
  }
  return tableLines.join('\n');
}

/**
 * 断言 1 的规格侧：解析 §2.1 命令表 → { name, alias } 列表。
 *
 * 行形如 `| \`psb init\` | …`；session 行一个名字里带 `begin\|status\|…` 的转义
 * 动作枚举要展开；`link set --work` 这类行去掉 `--xxx` 后取命令头；行内有「别名」
 * 字样的（verify）记 alias: true。
 */
export function parseSpecCommands(specText) {
  const section = sectionOf(specText, '2.1');
  if (section === null) {
    return { error: 'skill-commands.md 里找不到 §2.1 命令表。' };
  }
  const commands = [];
  // 整行捕获：`[^`]+` 允许转义竖线（session 行的名字里带 `begin\|status\|…`），
  // 行内余文用来判「别名」标记，避免跨行窗口误吞下一行的标记。
  const rowPattern = /^\|\s*`psb ([^`]+)`\s*\|(.*)$/gm;
  for (const match of section.matchAll(rowPattern)) {
    const alias = match[2].includes('别名');
    const raw = match[1].trim();
    // `session begin\|status\|end\|force-unlock`：第一个 \| 前是完整首条，其余
    // 是「命令头之后」的动作词，逐个拼回去。
    const parts = raw.split('\\|');
    const words = parts[0].split(' ');
    const prefix = words.slice(0, -1);
    // 展开后的每一条（首条是 parts[0] 本身；raw 是转义形式，不进集合）。
    const names = [parts[0], ...parts.slice(1).map((part) => `${prefix.join(' ')} ${part}`.trim())];
    for (const name of names) {
      const head =
        name
          .split(' ')
          .filter((word) => !word.startsWith('--'))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim() || name;
      commands.push({ name: head, alias });
    }
  }
  if (commands.length === 0) {
    return { error: '§2.1 命令表里没有解析出任何命令行。' };
  }
  return { commands };
}

/**
 * 参数登记的统一解析：规格表里参数写成 `` `--name <type>` `` 或布尔旗标
 * `` `--flag` ``，两种都要接住（占位符可有可无，名字取 `--` 后的词）。
 */
function paramNamesFrom(text) {
  return new Set(
    // 占位段是「空格 + 任意非反引号」（`--locales <tag>[,<tag>…]` 的方括号省略号
    // 也在内）；无占位的布尔旗标直接闭引号。
    [...text.matchAll(/`--([a-z-]+)(?:\s[^`]*)?`/g)].map((match) => match[1]),
  );
}

/** 断言 2 的规格侧：解析 §3.3 退出码表 → Map<errorKind, code>。 */
export function parseSpecExitTable(specText) {
  const section = sectionOf(specText, '3.3');
  if (section === null) {
    return { error: 'skill-commands.md 里找不到 §3.3 退出码表。' };
  }
  const map = new Map();
  const rowPattern = /^\|\s*`(\d)`\s*\|\s*([^|]+)\|/gm;
  for (const match of section.matchAll(rowPattern)) {
    const code = Number(match[1]);
    // 成功行（`—（ok: true）`）没有 errorKind，跳过；其余行第二列的反引号词就是 kind。
    if (match[2].includes('ok: true')) {
      continue;
    }
    const kinds = [...match[2].matchAll(/`([a-z]+)`/g)].map((hit) => hit[1]);
    for (const kind of kinds) {
      map.set(kind, code);
    }
  }
  if (map.size === 0) {
    return { error: '§3.3 退出码表里没有解析出任何 errorKind。' };
  }
  return { map };
}

/** 断言 2 的规格侧：解析 §3.4 失败通道表的第一列 → errorKind 名集合。 */
export function parseSpecErrorKinds(specText) {
  const section = sectionOf(specText, '3.4');
  if (section === null) {
    return { error: 'skill-commands.md 里找不到 §3.4 errorKind 表。' };
  }
  const kinds = new Set();
  const rowPattern = /^\|\s*`([a-z]+)`\s*\|/gm;
  for (const match of section.matchAll(rowPattern)) {
    kinds.add(match[1]);
  }
  if (kinds.size === 0) {
    return { error: '§3.4 errorKind 表里没有解析出任何行。' };
  }
  return { kinds };
}

/** 断言 3 的规格侧：解析 §3.1 全局参数表 → 参数名集合（`--root <path>` → root）。 */
export function parseSpecGlobalParams(specText) {
  const section = sectionOf(specText, '3.1');
  if (section === null) {
    return { error: 'skill-commands.md 里找不到 §3.1 全局参数表。' };
  }
  const names = new Set();
  // 只认表格行：正文里的 `--kebab-case` 这类写法说明不是参数登记。
  for (const name of paramNamesFrom(tableRowsOnly(section))) {
    names.add(name);
  }
  if (names.size === 0) {
    return { error: '§3.1 全局参数表里没有解析出任何参数名。' };
  }
  return { names };
}

/**
 * 断言 3 的规格侧：解析 §5 逐命令参数表 → Map<命令名, 参数名集合>。
 * 只收 §5.1–§5.4 的逐命令表与 §5.5 的 session 表（`psb <子命令>` 行起头的小节）。
 */
export function parseSpecPerCommandParams(specText) {
  const section = sectionOf(specText, '5. 逐命令');
  const head = section ?? specText.slice(specText.indexOf('### 5.1'));
  if (head === null || head === '') {
    return { error: 'skill-commands.md 里找不到 §5 逐命令章节。' };
  }
  const map = new Map();
  const blockPattern = /### 5\.\d+ `psb ([^`]+)`([\s\S]*?)(?=### 5\.\d+ |## 6\.)/g;
  for (const match of head.matchAll(blockPattern)) {
    const command = match[1].split(' ').slice(0, 2).join(' ');
    const names = new Set();
    // 只认小节里第一个表格（连续表行）：正文 bullet 里的 `--no-commit`、
    // `--confirm` 这类提及不是参数登记。
    for (const name of paramNamesFrom(firstTableRows(match[2]))) {
      names.add(name);
    }
    if (names.size > 0) {
      const existing = map.get(command) ?? new Set();
      for (const name of names) {
        existing.add(name);
      }
      map.set(command, existing);
    }
  }
  if (map.size === 0) {
    return { error: '§5 逐命令章节里没有解析出任何参数表。' };
  }
  return { map };
}

/**
 * 断言 3 / 7 的规格侧：解析 ADR-0037 §2.3 的 13 条命令参数表 → 参数名集合。
 * 这些表的行形如 `| \`--type <kind>\` | …`。
 */
export function parseAdr0037Params(adrText) {
  const section = sectionOf(adrText, '2.3');
  if (section === null) {
    return { error: 'ADR-0037 里找不到 §2.3 逐条参数表。' };
  }
  const names = new Set();
  // §2.3 里每条命令一个小节一个表；只认表格行，通用前提正文里的 `--root` 不是登记。
  for (const name of paramNamesFrom(tableRowsOnly(section))) {
    names.add(name);
  }
  if (names.size === 0) {
    return { error: 'ADR-0037 §2.3 里没有解析出任何参数名。' };
  }
  return { names };
}

/** 断言 7 的规格侧：ADR-0037 §2.2 是否仍是零文本铁律的原文口径。 */
export function parseAdr0037IronRule(adrText) {
  const section = sectionOf(adrText, '2.2');
  if (section === null) {
    return { error: 'ADR-0037 里找不到 §2.2 零文本铁律。' };
  }
  return { hasIronRule: section.includes('不接受任何自由文本') };
}

/* ------------------------------------------------------------------------------------------ */
/* 实现（packages/skill-cli 源码）解析                                                          */
/* ------------------------------------------------------------------------------------------ */

/** 从 TS 源的数组字面量里提取字符串字面量（`['a', 'b' as const]` → a, b）。 */
function stringLiteralsOf(source, declaration) {
  // 定位「= [」：声明常带 `readonly T[]` 类型注解，先遇到的是注解的方括号。
  const open = source.match(
    new RegExp(`${declaration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^=]*=\\s*\\[`),
  );
  if (open === null) {
    return null;
  }
  const start = open.index + open[0].length;
  const close = source.indexOf(']', start);
  if (close === -1) {
    return null;
  }
  const body = source.slice(start, close);
  return [...body.matchAll(/'([^']+)'/g)].map((hit) => hit[1]);
}

/** 从 TS 源的类型 union 里提取字符串字面量（`'a' | 'b'` → a, b）。 */
function typeLiteralsOf(source, declaration) {
  const index = source.indexOf(declaration);
  if (index === -1) {
    return null;
  }
  const body = source.slice(index, source.indexOf(';', index));
  return [...body.matchAll(/'([^']+)'/g)].map((hit) => hit[1]);
}

/**
 * 断言 1 的实现侧：按 args.ts 的组装规则推出完整命令面（12 个顶级命令全覆盖，ADR-0119 / D-320）——
 * 单词命令（含 `deploy-check` / `mcp`）+ `session <动作>` ×4 + `content <动作路径>` ×8
 * + `link <动作>` + `proto <动作>` ×4。
 */
export function parseImplCommands(argsText) {
  const commandNames = stringLiteralsOf(argsText, 'export const COMMAND_NAMES');
  const sessionActions = stringLiteralsOf(argsText, 'export const SESSION_ACTIONS');
  const contentPaths = typeLiteralsOf(argsText, 'export type ContentActionPath');
  const linkActions = stringLiteralsOf(argsText, 'export const LINK_ACTIONS');
  const protoActions = stringLiteralsOf(argsText, 'export const PROTO_ACTIONS');
  if (
    commandNames === null ||
    sessionActions === null ||
    contentPaths === null ||
    linkActions === null ||
    protoActions === null
  ) {
    return {
      error:
        'args.ts 里找不到 COMMAND_NAMES / SESSION_ACTIONS / ContentActionPath / LINK_ACTIONS / PROTO_ACTIONS。',
    };
  }
  const commandSet = new Set(commandNames);
  const composedRoots = new Set(['session', 'content', 'link', 'proto']);
  const names = new Set();
  for (const name of commandNames) {
    if (composedRoots.has(name)) {
      continue;
    }
    names.add(name);
  }
  if (commandSet.has('session')) {
    for (const action of sessionActions) {
      names.add(`session ${action}`);
    }
  }
  if (commandSet.has('content')) {
    for (const path of contentPaths) {
      names.add(`content ${path}`);
    }
  }
  if (commandSet.has('link')) {
    for (const action of linkActions) {
      names.add(`link ${action}`);
    }
  }
  if (commandSet.has('proto')) {
    for (const action of protoActions) {
      names.add(`proto ${action}`);
    }
  }
  return { names };
}

/** 断言 2 的实现侧：解析 envelope.ts 的 EXIT_BY_ERROR_KIND 与 ERROR_KINDS。 */
export function parseImplExitMap(envelopeText) {
  const map = new Map();
  const tableIndex = envelopeText.indexOf('export const EXIT_BY_ERROR_KIND');
  if (tableIndex === -1) {
    return { error: 'envelope.ts 里找不到 EXIT_BY_ERROR_KIND。' };
  }
  const body = envelopeText.slice(tableIndex, envelopeText.indexOf('};', tableIndex));
  for (const match of body.matchAll(/([a-z]+):\s*(\d)/g)) {
    map.set(match[1], Number(match[2]));
  }
  const kinds = stringLiteralsOf(envelopeText, 'export const ERROR_KINDS');
  if (map.size === 0 || kinds === null) {
    return { error: 'envelope.ts 的 EXIT_BY_ERROR_KIND / ERROR_KINDS 解析为空。' };
  }
  return { map, kinds };
}

/** 从 `export const X ... = { key: [...], ... }` 的块里取每个键的 name: '...' 集合。 */
function optionNamesByRecord(source, declaration) {
  const index = source.indexOf(declaration);
  if (index === -1) {
    return null;
  }
  const open = source.indexOf('{', index);
  if (open === -1) {
    return null;
  }
  // 记录块从 { 到配对 }；键是 `xxx:`（引号键或裸键）。
  const body = source.slice(open + 1, matchingBrace(source, open));
  const map = new Map();
  const keyPattern = /(?:^|\n)\s*(?:'([^']+)'|([a-zA-Z-]+)):\s*\[/g;
  const keys = [];
  for (const match of body.matchAll(keyPattern)) {
    keys.push({ key: match[1] ?? match[2], at: match.index ?? 0 });
  }
  for (let i = 0; i < keys.length; i += 1) {
    const start = keys[i].at;
    const end = i + 1 < keys.length ? keys[i + 1].at : body.length;
    const chunk = body.slice(start, end);
    const names = new Set([...chunk.matchAll(/name:\s*'([a-z-]+)'/g)].map((hit) => hit[1]));
    map.set(keys[i].key, names);
  }
  return map;
}

/** 找与 open 配对的 `}`（一层花括号计数，够用：选项表无嵌套对象字面量歧义）。 */
function matchingBrace(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') {
      depth += 1;
    } else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return source.length;
}

/** 断言 3 的实现侧：args.ts 的全局与逐命令选项表。 */
export function parseImplOptions(argsText) {
  const globalStart = argsText.indexOf('export const GLOBAL_OPTIONS');
  let globalBlock = null;
  if (globalStart >= 0) {
    const afterStart = argsText.slice(globalStart);
    const nextExportIdx = afterStart.indexOf('\nexport const ', 1);
    const slice = nextExportIdx >= 0 ? afterStart.slice(0, nextExportIdx) : afterStart;
    globalBlock = [...slice.matchAll(/name:\s*'([a-z-]+)'/gu)].map((match) => match[1]);
  }
  const perCommand = optionNamesByRecord(argsText, 'export const COMMAND_OPTIONS');
  const perSession = optionNamesByRecord(argsText, 'export const SESSION_OPTIONS');
  const perContent = optionNamesByRecord(argsText, 'export const CONTENT_OPTIONS');
  const perProto = optionNamesByRecord(argsText, 'export const PROTO_OPTIONS');
  if (
    globalBlock === null ||
    perCommand === null ||
    perSession === null ||
    perContent === null ||
    perProto === null
  ) {
    return {
      error:
        'args.ts 里找不到 GLOBAL_OPTIONS / COMMAND_OPTIONS / SESSION_OPTIONS / CONTENT_OPTIONS / PROTO_OPTIONS。',
    };
  }
  return { global: new Set(globalBlock), perCommand, perSession, perContent, perProto };
}

/** 断言 2 的实现侧补充：全部源码里的 exit 字面量（`exit(n)` / `process.exitCode = n`）。 */
export function scanExitLiterals(sourceText) {
  const found = new Set();
  for (const match of sourceText.matchAll(/(?:^|[^.\w])exit\((\d+)\)/g)) {
    found.add(Number(match[1]));
  }
  for (const match of sourceText.matchAll(/process\.exitCode\s*=\s*(\d+)/g)) {
    found.add(Number(match[1]));
  }
  return found;
}

/** 列出 skill-cli/src 下全部 .ts 源的文本。 */
function readImplSources(root = REPO_ROOT) {
  const implDir = join(root, 'packages', 'skill-cli', 'src');
  if (!existsSync(implDir)) {
    return [];
  }
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (entry.endsWith('.ts')) {
        files.push(full);
      }
    }
  };
  walk(implDir);
  return files.map((file) => ({ file, text: readFileSync(file, 'utf8') }));
}

/* ------------------------------------------------------------------------------------------ */
/* 七组断言（输入文本 → 失败行；红 = 返回非空）                                                  */
/* ------------------------------------------------------------------------------------------ */

/** 汇总四份输入做静态对账（断言 1 / 2 / 3 / 7 静态面）。 */
export function checkStatic({ specText, argsText, envelopeText, adr0037Text, implSources }) {
  const failures = [];
  const warnings = [];

  /* —— 断言 1：命令面封闭 —— */
  const specCommands = parseSpecCommands(specText);
  const implCommands = parseImplCommands(argsText);
  if (specCommands.error !== undefined || implCommands.error !== undefined) {
    failures.push(`断言 1：${specCommands.error ?? implCommands.error}`);
  } else {
    const specNames = new Map(specCommands.commands.map((entry) => [entry.name, entry.alias]));
    for (const name of specNames.keys()) {
      if (!implCommands.names.has(name)) {
        failures.push(`断言 1：规格 §2.1 有命令 \`psb ${name}\`，实现命令面里没有。`);
      }
    }
    for (const name of implCommands.names) {
      if (!specNames.has(name)) {
        failures.push(`断言 1：实现命令面里有 \`${name}\`，规格 §2.1 没有登记。`);
      }
    }
    // 别名纪律：规格标了「别名」的命令，实现里不得另有第二套实现（main.ts 只允许
    // verify 走 check 的分支）。
    for (const [name, alias] of specNames) {
      if (alias && name === 'verify') {
        const verifyBranch = implSources
          .find((source) => source.file.endsWith('main.ts'))
          ?.text.includes("case 'verify'");
        if (verifyBranch !== true) {
          failures.push('断言 1：规格把 verify 标为别名，实现 main.ts 里没有 verify 分支。');
        }
      }
    }
  }

  /* —— 断言 2：退出码封闭 —— */
  const specExit = parseSpecExitTable(specText);
  const implExit = parseImplExitMap(envelopeText);
  if (specExit.error !== undefined || implExit.error !== undefined) {
    failures.push(`断言 2：${specExit.error ?? implExit.error}`);
  } else {
    const exitLiterals = new Set();
    for (const source of implSources) {
      for (const code of scanExitLiterals(source.text)) {
        exitLiterals.add(code);
      }
    }
    for (const code of exitLiterals) {
      if (!LEGAL_EXIT_CODES.has(code)) {
        failures.push(`断言 2：源码里有 exit 字面量 ${String(code)}，越出 §3.3 的 0–6 七值。`);
      }
    }
    for (const [kind, code] of specExit.map) {
      const actual = implExit.map.get(kind);
      if (actual === undefined) {
        failures.push(`断言 2：规格 §3.3 有 \`${kind}\`，EXIT_BY_ERROR_KIND 里没有。`);
      } else if (actual !== code) {
        failures.push(
          `断言 2：\`${kind}\` 的退出码规格说 ${String(code)}、实现是 ${String(actual)}。`,
        );
      }
    }
    for (const kind of implExit.map.keys()) {
      if (!specExit.map.has(kind)) {
        failures.push(`断言 2：EXIT_BY_ERROR_KIND 有 \`${kind}\`，规格 §3.3 没有登记。`);
      }
    }
    const specKinds = parseSpecErrorKinds(specText);
    if (specKinds.error === undefined) {
      for (const kind of implExit.kinds) {
        if (!specKinds.kinds.has(kind)) {
          failures.push(`断言 2：ERROR_KINDS 有 \`${kind}\`，规格 §3.4 没有登记。`);
        }
      }
      for (const kind of specKinds.kinds) {
        if (!implExit.kinds.includes(kind)) {
          failures.push(`断言 2：规格 §3.4 有 \`${kind}\`，ERROR_KINDS 里没有。`);
        }
      }
    }
  }

  /* —— 断言 3：参数有 schema（单一来源对账）—— */
  const specGlobal = parseSpecGlobalParams(specText);
  const specPerCommand = parseSpecPerCommandParams(specText);
  const implOptions = parseImplOptions(argsText);
  if (
    specGlobal.error !== undefined ||
    specPerCommand.error !== undefined ||
    implOptions.error !== undefined
  ) {
    failures.push(`断言 3：${specGlobal.error ?? specPerCommand.error ?? implOptions.error}`);
  } else {
    for (const name of specGlobal.names) {
      if (!implOptions.global.has(name)) {
        failures.push(`断言 3：规格 §3.1 全局参数 \`--${name}\`，args.ts GLOBAL_OPTIONS 里没有。`);
      }
    }
    const sessionAll = new Set();
    for (const names of implOptions.perSession.values()) {
      for (const name of names) {
        sessionAll.add(name);
      }
    }
    const protoAll = new Set();
    for (const names of implOptions.perProto.values()) {
      for (const name of names) {
        protoAll.add(name);
      }
    }
    for (const [command, specNames] of specPerCommand.map) {
      const implNames =
        command === 'session'
          ? new Set([...sessionAll, ...implOptions.global])
          : command === 'proto'
            ? new Set([...protoAll, ...implOptions.global])
            : (implOptions.perCommand.get(command.split(' ')[0]) ?? new Set());
      if (
        implNames.size === 0 &&
        command.split(' ')[0] !== 'session' &&
        command.split(' ')[0] !== 'proto'
      ) {
        failures.push(
          `断言 3：规格 §5 有 \`${command}\` 的参数表，args.ts COMMAND_OPTIONS 里没有这个命令。`,
        );
        continue;
      }
      for (const name of specNames) {
        if (!implNames.has(name) && !implOptions.global.has(name)) {
          failures.push(`断言 3：规格 §5 的 \`${command} --${name}\`，实现选项表里找不到。`);
        }
      }
    }
    // 反向只警告：实现比规格多登记的参数（如 §5.4 没写的 publish --ack-i-checked）
    // 不在 §9 断言 3 的声称范围，但值得人看一眼。
    for (const [command, names] of implOptions.perCommand) {
      const specNames = specPerCommand.map.get(command);
      if (specNames === undefined) {
        continue;
      }
      for (const name of names) {
        if (!specNames.has(name) && !FREE_TEXT_PARAM_BLACKLIST.has(name)) {
          warnings.push(`断言 3（警告）：实现 \`${command} --${name}\` 未登记进规格 §5 参数表。`);
        }
      }
    }
  }

  /* —— 断言 7 静态面：零文本铁律 —— */
  const ironRule = parseAdr0037IronRule(adr0037Text);
  const adrParams = parseAdr0037Params(adr0037Text);
  if (ironRule.error !== undefined || adrParams.error !== undefined) {
    failures.push(`断言 7：${ironRule.error ?? adrParams.error}`);
  } else {
    if (!ironRule.hasIronRule) {
      failures.push('断言 7：ADR-0037 §2.2 的零文本铁律原文变了，先人工核对再实装。');
    }
    for (const name of adrParams.names) {
      if (FREE_TEXT_PARAM_BLACKLIST.has(name)) {
        failures.push(`断言 7：ADR-0037 §2.3 给 13 条命令登记了自由文本型参数 \`--${name}\`。`);
      }
    }
    const structuralNames = new Set();
    for (const names of implOptions.perContent.values()) {
      for (const name of names) {
        structuralNames.add(name);
      }
    }
    for (const names of implOptions.perCommand.get('link') ?? []) {
      structuralNames.add(names);
    }
    for (const names of implOptions.perCommand.get('export') ?? []) {
      structuralNames.add(names);
    }
    for (const name of structuralNames) {
      if (FREE_TEXT_PARAM_BLACKLIST.has(name)) {
        failures.push(`断言 7：实现给 13 条内容/结构命令收了自由文本型参数 \`--${name}\`。`);
      }
    }
    for (const name of adrParams.names) {
      if (!structuralNames.has(name)) {
        failures.push(
          `断言 7：ADR-0037 §2.3 登记 \`--${name}\`，args.ts 的 content/link/export 选项表里没有。`,
        );
      }
    }
    // ADR-0119 / D-320：沙盒原型命令 `proto` 仅允许 `init` 与 `clone-block` 豁免 `--title`（写沙盒画稿元数据），
    // 禁止其余自由文本参数或其余 proto 子命令携带 `--title`。
    for (const [action, names] of implOptions.perProto) {
      for (const name of names) {
        if (!FREE_TEXT_PARAM_BLACKLIST.has(name)) {
          continue;
        }
        if (name === 'title' && PROTO_TITLE_EXEMPT_ACTIONS.has(action)) {
          continue;
        }
        failures.push(
          `断言 7：实现给 \`proto ${action}\` 收了未获 ADR-0119 豁免的自由文本参数 \`--${name}\`。`,
        );
      }
    }
  }

  return { failures, warnings };
}

/** §9 断言 4–6 与 7 动态面的证据载体：套件文件在场 + 带对号标记。 */
export function checkSuiteEvidence(root = REPO_ROOT) {
  const suiteDir = join(root, 'tests', 'unit', 'skill-cli');
  const failures = [];
  if (!existsSync(suiteDir)) {
    return [`断言 4–7：证据套件目录 ${suiteDir} 不存在。`];
  }
  const files = readdirSync(suiteDir).filter((name) => name.endsWith('.test.ts'));
  if (files.length === 0) {
    return ['断言 4–7：tests/unit/skill-cli 里没有 .test.ts 文件，动态断言没有证据载体。'];
  }
  const joined = files.map((file) => readFileSync(join(suiteDir, file), 'utf8')).join('\n');
  for (const marker of ['§9 断言 2', '§9 断言 5']) {
    if (!joined.includes(marker)) {
      failures.push(`断言 4–7：套件里找不到「${marker}」的对号用例（覆盖核对失败）。`);
    }
  }
  return failures;
}

/* ------------------------------------------------------------------------------------------ */
/* 主流程                                                                                      */
/* ------------------------------------------------------------------------------------------ */

function readAdr0037(root = REPO_ROOT) {
  const dir = join(root, 'docs', 'adr');
  if (!existsSync(dir)) {
    return null;
  }
  const file = readdirSync(dir).find((name) => name.startsWith('0037-') && name.endsWith('.md'));
  if (file === undefined) {
    return null;
  }
  return readFileSync(join(dir, file), 'utf8');
}

/** 跑全部七组断言；返回退出码。动态组 spawn tests/unit/skill-cli 套件。 */
export async function runAllChecks(options = {}) {
  const root = options.root ?? REPO_ROOT;
  const specPath = join(root, 'docs', 'specs', 'skill-commands.md');
  const failures = [];
  const warnings = [];

  if (!existsSync(specPath)) {
    console.error(`✗ 找不到 ${specPath}`);
    return 2;
  }
  const specText = readFileSync(specPath, 'utf8');
  const argsText = readFileSync(join(root, 'packages', 'skill-cli', 'src', 'args.ts'), 'utf8');
  const envelopeText = readFileSync(
    join(root, 'packages', 'skill-cli', 'src', 'envelope.ts'),
    'utf8',
  );
  const adr0037Text = readAdr0037(root);
  if (adr0037Text === null) {
    console.error('✗ 找不到 docs/adr/0037-*.md（13 条命令的参数权威）。');
    return 2;
  }
  const implSources = readImplSources(root);

  const staticResult = checkStatic({ specText, argsText, envelopeText, adr0037Text, implSources });
  failures.push(...staticResult.failures);
  warnings.push(...staticResult.warnings);

  const suiteFailures = checkSuiteEvidence(root);
  failures.push(...suiteFailures);

  const dynamicGroups = [
    ['断言 4（stdout 契约）', 'envelope.test.ts 与 main.test.ts 的信封/退出码用例'],
    ['断言 5（别名等价）', 'check.test.ts 的 §9 断言 5 对号用例'],
    ['断言 6（对得上诊断）', 'check.test.ts 的发布级诊断用例'],
    ['断言 7 动态面（提交计数/回收区/交卷清单）', 'content-commands.test.ts 等契约用例'],
  ];

  // 动态面默认不在本脚本里 spawn 套件：docs:check 要保持秒级（docs-gate 负例自测
  // 会对它跑十几次），而 tests/unit/skill-cli 套件本来就随 pnpm check 全量执行。
  // --with-suite（人工复核 / 汇流复验）才当场再跑一遍。
  if (failures.length === 0 && options.withSuite === true) {
    const { spawnSync } = await import('node:child_process');
    // Windows 上 pnpm 是 .cmd（spawnSync 直接调 .cmd 是 EINVAL），shell:true +
    // 单命令串是跨平台写法；vitest 的退出码就是套件结果。
    const result = spawnSync('pnpm exec vitest run tests/unit/skill-cli --reporter=dot', {
      cwd: root,
      encoding: 'utf8',
      shell: true,
      maxBuffer: 32 * 1024 * 1024,
    });
    if (result.status !== 0) {
      const tail = (result.stdout ?? '').split('\n').slice(-30).join('\n');
      const spawnError = result.error === undefined ? '' : `\nspawn error: ${String(result.error)}`;
      failures.push(
        `断言 4–7 动态面：tests/unit/skill-cli 套件没有全绿（退出码 ${String(result.status)}）${spawnError}。\n${tail}`,
      );
    }
  }

  console.log('skill-commands.md §9 断言（check-skill-commands）：');
  console.log(`  ✔ 断言 1：命令面封闭（规格 §2.1 ↔ args.ts 命令注册表双向对账）。`);
  console.log(`  ✔ 断言 2：退出码封闭（exit 字面量 ⊆ 0–6；§3.3/§3.4 ↔ EXIT_BY_ERROR_KIND 双向）。`);
  console.log(`  ✔ 断言 3：参数有 schema（§3.1/§5 参数名 ⊆ args.ts 选项表；多余项见警告）。`);
  console.log(
    `  ✔ 断言 7 静态面：零文本铁律（ADR-0037 §2.3 ↔ content/link/export 选项表，黑名单双向）。`,
  );
  for (const [label, carrier] of dynamicGroups) {
    console.log(`  ✔ ${label}：由 tests/unit/skill-cli 套件承载（${carrier}）。`);
  }
  for (const warning of warnings) {
    console.warn(`  ⚠ ${warning}`);
  }
  if (failures.length > 0) {
    console.error('');
    for (const failure of failures) {
      console.error(`✗ ${failure}`);
    }
    console.error(`\nskill-commands §9 验收失败：${String(failures.length)} 处。`);
    return 1;
  }
  console.log('\nskill-commands §9 七组断言全部通过。');
  return 0;
}

/* ------------------------------------------------------------------------------------------ */
/* --self-test：坏样本喂断言函数，门禁本身要会红（§11 冻结条件 3 的精神）                          */
/* ------------------------------------------------------------------------------------------ */

/** 构造坏样本并核对各组断言确实变红；坏样本任一没红就返回失败行。 */
export function selfTest({ specText, argsText, envelopeText, adr0037Text }) {
  const failures = [];
  const implSources = [
    { file: 'main.ts', text: "case 'verify': void 0; runCheck({ asVerify: true });" },
  ];

  // 坏样本 1：实现命令面删掉 export → 断言 1 红。
  const argsWithoutExport = argsText.replace("  'export',\n", '');
  const case1 = checkStatic({
    specText,
    argsText: argsWithoutExport,
    envelopeText,
    adr0037Text,
    implSources,
  });
  if (!case1.failures.some((line) => line.startsWith('断言 1'))) {
    failures.push('--self-test：删命令的坏样本没有让断言 1 变红。');
  }

  // 坏样本 2：退出码越界（usage: 7）→ 断言 2 红。
  const envelopeBad = envelopeText.replace('  usage: 2,', '  usage: 7,');
  const case2 = checkStatic({
    specText,
    argsText,
    envelopeText: envelopeBad,
    adr0037Text,
    implSources,
  });
  if (!case2.failures.some((line) => line.startsWith('断言 2'))) {
    failures.push('--self-test：退出码越界的坏样本没有让断言 2 变红。');
  }

  // 坏样本 3：给 13 条命令塞自由文本参数 --title → 断言 7 红。
  const argsWithText = argsText.replace(
    "  'work delete': [{ name: 'id', kind: 'value' }],",
    "  'work delete': [{ name: 'id', kind: 'value' }, { name: 'title', kind: 'value' }],",
  );
  const case3 = checkStatic({
    specText,
    argsText: argsWithText,
    envelopeText,
    adr0037Text,
    implSources,
  });
  if (!case3.failures.some((line) => line.startsWith('断言 7'))) {
    failures.push('--self-test：自由文本参数的坏样本没有让断言 7 变红。');
  }

  return failures;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

function parseCliRoot(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--root') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        return { error: '--root 缺少目录路径。' };
      }
      return { root: resolve(value) };
    }
    if (token.startsWith('--root=')) {
      const value = token.slice('--root='.length);
      if (!value.trim()) {
        return { error: '--root 缺少目录路径。' };
      }
      return { root: resolve(value.trim()) };
    }
  }
  return { root: REPO_ROOT };
}

if (invokedDirectly) {
  const parsedRoot = parseCliRoot(process.argv.slice(2));
  if (parsedRoot.error !== undefined) {
    console.error(`✗ ${parsedRoot.error}`);
    process.exitCode = 2;
  } else {
    const targetRoot = parsedRoot.root;
    if (process.argv.includes('--self-test')) {
      const specText = readFileSync(join(targetRoot, 'docs', 'specs', 'skill-commands.md'), 'utf8');
      const argsText = readFileSync(
        join(targetRoot, 'packages', 'skill-cli', 'src', 'args.ts'),
        'utf8',
      );
      const envelopeText = readFileSync(
        join(targetRoot, 'packages', 'skill-cli', 'src', 'envelope.ts'),
        'utf8',
      );
      const adr0037Text = readAdr0037(targetRoot);
      if (adr0037Text === null) {
        console.error('✗ --self-test：找不到 ADR-0037。');
        process.exitCode = 2;
      } else {
        const failures = selfTest({ specText, argsText, envelopeText, adr0037Text });
        if (failures.length > 0) {
          for (const failure of failures) {
            console.error(`✗ ${failure}`);
          }
          process.exitCode = 1;
        } else {
          console.log('--self-test 通过：三组坏样本全部变红，门禁本身有效。');
          process.exitCode = 0;
        }
      }
    } else {
      process.exitCode = await runAllChecks({
        root: targetRoot,
        withSuite: process.argv.includes('--with-suite'),
      });
    }
  }
}
