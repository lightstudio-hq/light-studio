#!/usr/bin/env node
/**
 * 文档对账门禁（规划清单 §5.1 三层测试的「文档对账」层）。
 *
 * 扫 .agents/skills/ 各卡目录的 SKILL.md（16 份说明书）里的 `psb …` 示例，与
 * `packages/skill-cli/src/args.ts` 的命令表（参数解析的唯一来源，program.ts 只是投影）
 * 对账。只查**存在性**，不查语义：
 *   1. 命令名：示例里的命令路径（如 `content work create`）在命令表里真实存在；
 *   2. 参数名：示例里的 `--xxx` 在全局选项或该命令自己的选项表里真实存在
 *      （值对不对、组合是否构成合法调用是语义，归触发测试层）；
 *   3. 卡名：正文里提到的 `psb-xxx` 卡在 `.agents/skills/` 下真实存在；
 *   4. 脚本路径：说明书里写的 `scripts/*.mjs` 之类在仓库里真实存在。
 *
 * 语义层（智能体有没有挑对卡、调对命令）不在这里——那是不确定、花钱、慢的触发测试，
 * 单列 `pnpm test:trigger`（规划清单 §5.1：不进 pnpm check）。
 *
 * 用法：node scripts/check-commands-docs.mjs [--root <目录>]
 * 退出码：0 全绿；1 有违规；2 用法错误。
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SKILLS_DIR_RELATIVE = '.agents/skills';
const ARGS_RELATIVE = 'packages/skill-cli/src/args.ts';

/** 解析 `--root`；不认识的参数当用法错（返回 null → exit 2）。 */
function parseArgs(argv) {
  const options = { root: process.cwd() };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--root') {
      const value = argv[index + 1];
      if (value === undefined) {
        return null;
      }
      options.root = path.resolve(value);
      index += 1;
    } else {
      return null;
    }
  }
  return options;
}

/**
 * 从 openIndex 起取一个配平的块（花括号或方括号），跳过字符串字面量与注释。
 * args.ts 的选项表是规整的嵌套字面量，同型配对足够；解析失败返回 null。
 */
function sliceBalanced(source, openIndex) {
  const open = source[openIndex];
  const close = open === '{' ? '}' : open === '[' ? ']' : null;
  if (close === null) {
    return null;
  }
  let depth = 0;
  let index = openIndex;
  let quote = null;
  while (index < source.length) {
    const char = source[index];
    if (quote !== null) {
      if (char === String.fromCharCode(92)) {
        index += 2;
        continue;
      }
      if (char === quote) {
        quote = null;
      }
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 2;
      continue;
    }
    if (char === open) {
      depth += 1;
    } else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openIndex, index + 1);
      }
    }
    index += 1;
  }
  return null;
}

/** 取 `export type X = 'a' | 'b' | …;`（或 `export const X = ['a'] as const`）里的字面量。 */
/** 取 `export type X = 'a' | 'b' | …;`（或 `export const X = ['a'] as const`）里的字面量。 */
function extractLiterals(source, declaration) {
  const match = source.match(new RegExp(`export (?:type|const) ${declaration}[^=;]*=(.+?);`, 's'));
  if (match === null) {
    return null;
  }
  return [...match[1].matchAll(/'([^']+)'/gu)].map((item) => item[1]);
}

/** 找 `export const NAME` 声明里第一个配平块（花括号或方括号）的起点。 */
function findBlockStart(source, name) {
  const marker = `export const ${name}`;
  let at = source.indexOf(marker);
  while (at !== -1 && /[A-Za-z0-9_$]/.test(source[at + marker.length] ?? '')) {
    at = source.indexOf(marker, at + 1);
  }
  if (at === -1) {
    return -1;
  }
  // 类型注解里也有方括号（如 readonly OptionSpec[]），块起点要跳到赋值等号之后找。
  const eq = source.indexOf('=', at + marker.length);
  if (eq === -1) {
    return -1;
  }
  const from = eq;
  const brace = source.indexOf('{', from);
  const bracket = source.indexOf('[', from);
  if (brace === -1 && bracket === -1) {
    return -1;
  }
  if (bracket === -1 || (brace !== -1 && brace < bracket)) {
    return brace;
  }
  return bracket;
}

/** 从一个选项数组块里取全部 `name: 'xxx'`。 */
function extractOptionNames(block) {
  return [...block.matchAll(/name:\s*'([^']+)'/gu)].map((item) => item[1]);
}

/**
 * 对象字面量（COMMAND_OPTIONS / CONTENT_OPTIONS / SESSION_OPTIONS）→ 键 → 选项名数组。
 * 键带引号与否都认（args.ts 里 force-unlock 与 work create 带引号、其余裸写）。
 */
function extractOptionTable(source, name) {
  const start = findBlockStart(source, name);
  if (start === -1 || source[start] !== '{') {
    return null;
  }
  const block = sliceBalanced(source, start);
  if (block === null) {
    return null;
  }
  const table = {};
  const keyPattern = /(?:^|[,{\n])\s*(?:'([^']+)'|([A-Za-z][A-Za-z0-9]*))\s*:\s*\[/gu;
  for (const match of block.matchAll(keyPattern)) {
    const key = match[1] ?? match[2];
    const arrayStart = match.index + match[0].length - 1;
    const arrayBlock = sliceBalanced(block, arrayStart);
    if (arrayBlock === null) {
      return null;
    }
    table[key] = extractOptionNames(arrayBlock);
  }
  return table;
}

/**
 * 从 args.ts 源码抽整张命令表。
 * 返回 `{ error }` 表示解析失败（args.ts 结构变了，先改这里的抽取器）。
 */
export function extractCommandTable(argsSource) {
  const commandNames = extractLiterals(argsSource, 'CommandName');
  const sessionActions = extractLiterals(argsSource, 'SessionAction');
  const contentActions = extractLiterals(argsSource, 'ContentAction');
  const contentEntityActions = extractLiterals(argsSource, 'ContentEntityAction');
  const protoActions = extractLiterals(argsSource, 'ProtoAction');
  const linkActions = extractLiterals(argsSource, 'LINK_ACTIONS');
  const globalStart = findBlockStart(argsSource, 'GLOBAL_OPTIONS');
  const globalOptions =
    globalStart === -1 ? null : extractOptionNames(sliceBalanced(argsSource, globalStart) ?? '');
  const commandOptions = extractOptionTable(argsSource, 'COMMAND_OPTIONS');
  const contentOptions = extractOptionTable(argsSource, 'CONTENT_OPTIONS');
  const sessionOptions = extractOptionTable(argsSource, 'SESSION_OPTIONS');
  const protoOptions = extractOptionTable(argsSource, 'PROTO_OPTIONS');

  const missing = [
    ['CommandName', commandNames],
    ['SessionAction', sessionActions],
    ['ContentAction', contentActions],
    ['ContentEntityAction', contentEntityActions],
    ['ProtoAction', protoActions],
    ['LINK_ACTIONS', linkActions],
    ['GLOBAL_OPTIONS', globalOptions],
    ['COMMAND_OPTIONS', commandOptions],
    ['CONTENT_OPTIONS', contentOptions],
    ['SESSION_OPTIONS', sessionOptions],
    ['PROTO_OPTIONS', protoOptions],
  ]
    .filter(([, value]) => value === null || value.length === 0)
    .map(([name]) => name);
  if (missing.length > 0) {
    return {
      error: `args.ts 里没解析到：${missing.join('、')}（抽取器跟不上 args.ts 的形状了）。`,
    };
  }
  return {
    table: {
      commandNames,
      sessionActions,
      contentActions,
      contentEntityActions,
      protoActions,
      linkActions,
      globalOptions,
      commandOptions,
      contentOptions,
      sessionOptions,
      protoOptions,
    },
  };
}

/**
 * 校验一条调用的命令路径与选项名（tokens 不带 `psb` 前缀）。
 * 返回 null = 通过；否则 `{ kind, detail }`。只查存在性：多余的位置参数、参数值、
 * 参数组合的合法性都是语义，不在这里判。
 */
export function checkCommandTokens(tokens, table) {
  const startsWithOption = (token) => token.startsWith('--');
  const first = tokens.find((token) => !startsWithOption(token));
  if (first === undefined) {
    // `psb --help` 这类只有全局旗标的调用是合法的；旗标在下面统一校。
    return checkOptionTokens(tokens, table.globalOptions, [], null);
  }
  if (!table.commandNames.includes(first)) {
    return { kind: '命令名', detail: first };
  }
  const rest = tokens.slice(tokens.indexOf(first) + 1);
  let pathLabel = first;
  let subOptions = [];
  const nextWord = () => rest.find((token) => !startsWithOption(token));

  if (first === 'session') {
    const word = nextWord();
    if (word === undefined) {
      return {
        kind: '命令名不完整',
        detail: 'session 需要动作（begin | status | end | force-unlock）',
      };
    }
    if (!table.sessionActions.includes(word)) {
      return { kind: '命令名', detail: `session ${word}` };
    }
    pathLabel = `session ${word}`;
    subOptions = table.sessionOptions[word] ?? [];
  } else if (first === 'content') {
    const action = nextWord();
    if (action === undefined) {
      return {
        kind: '命令名不完整',
        detail: 'content 需要动作（list | show | work | collection | hide | restore）',
      };
    }
    if (!table.contentActions.includes(action)) {
      return { kind: '命令名', detail: `content ${action}` };
    }
    pathLabel = `content ${action}`;
    let optionKey = action;
    if (action === 'work' || action === 'collection') {
      const after = rest.slice(rest.indexOf(action) + 1);
      const entityAction = after.find((token) => !startsWithOption(token));
      if (entityAction === undefined) {
        return { kind: '命令名不完整', detail: `content ${action} 需要 create | delete` };
      }
      if (!table.contentEntityActions.includes(entityAction)) {
        return { kind: '命令名', detail: `content ${action} ${entityAction}` };
      }
      pathLabel = `content ${action} ${entityAction}`;
      // CONTENT_OPTIONS 的键不带 `content ` 前缀（args.ts 里是 'list' / 'work create'）。
      optionKey = `${action} ${entityAction}`;
    }
    subOptions = table.contentOptions[optionKey] ?? [];
  } else if (first === 'link') {
    const action = nextWord();
    if (action === undefined) {
      return { kind: '命令名不完整', detail: 'link 需要子命令（set）' };
    }
    if (!table.linkActions.includes(action)) {
      return { kind: '命令名', detail: `link ${action}` };
    }
    pathLabel = `link ${action}`;
    subOptions = table.commandOptions[pathLabel] ?? table.commandOptions[first] ?? [];
  } else if (first === 'proto') {
    const action = nextWord();
    if (action === undefined) {
      return {
        kind: '命令名不完整',
        detail: 'proto 需要动作（init | check | promote | clone-block）',
      };
    }
    if (!table.protoActions.includes(action)) {
      return { kind: '命令名', detail: `proto ${action}` };
    }
    pathLabel = `proto ${action}`;
    subOptions = table.protoOptions[action] ?? [];
  }

  const commandLevel = table.commandOptions[first] ?? [];
  return checkOptionTokens(rest, table.globalOptions, [...commandLevel, ...subOptions], pathLabel);
}

/** 选项名存在性：全局 ∪ 命令级 ∪ 子命令级。 */
function checkOptionTokens(tokens, globalOptions, localOptions, pathLabel) {
  for (const token of tokens) {
    if (!token.startsWith('--')) {
      continue;
    }
    const name = token.slice(2);
    if (name === '' || (!globalOptions.includes(name) && !localOptions.includes(name))) {
      return {
        kind: '参数名',
        detail: pathLabel === null ? token : `${token}（${pathLabel} 不收这个选项）`,
      };
    }
  }
  return null;
}

/** 逐层收集 SKILL.md（目录读不出来当空）。 */
async function listSkillFiles(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await listSkillFiles(absolute)));
    } else if (entry.isFile() && (entry.name === 'SKILL.md' || entry.name === 'SKILL.en.md')) {
      found.push(absolute);
    }
  }
  return found;
}

/** 行号（1 起）：失败要能定位到行。 */
function lineOf(content, index) {
  return content.slice(0, index).split('\n').length;
}

/** 对一份 SKILL.md 跑全部四类存在性检查。 */
function checkSkillFile(relativeName, content, table, skillsDir, root) {
  const failures = [];
  const at = (index) => `${relativeName}:${lineOf(content, index)}`;

  // 1+2. `psb …` 示例：命令名与参数名。
  for (const match of content.matchAll(/`([^`\n]+)`/gu)) {
    const span = match[1].trim();
    if (span !== 'psb' && !span.startsWith('psb ')) {
      continue;
    }
    const tokens = span.split(/\s+/u).slice(1);
    const problem = checkCommandTokens(tokens, table);
    if (problem !== null) {
      failures.push(
        `${at(match.index)}：\`${span}\` 里的${problem.kind}「${problem.detail}」在 args.ts 的命令表里不存在。`,
      );
    }
  }

  // 3. 卡名：提到的 `psb-xxx` 必须是真实存在的卡（有 SKILL.md 的目录）。
  // 使用反向否定后行排除 CSS 变量（--psb-bg）和隐藏文件（.psb-digest）等非卡名 token。
  for (const match of content.matchAll(/(?<![A-Za-z0-9_.-])psb-[a-z][a-z0-9-]*/gu)) {
    const name = match[0];
    if (!existsSync(path.join(skillsDir, name, 'SKILL.md'))) {
      failures.push(`${at(match.index)}：提到的卡「${name}」在 .agents/skills/ 下不存在。`);
    }
  }

  // 4. 脚本路径：说明书里写的 scripts/*.mjs 之类必须真实存在。
  for (const match of content.matchAll(/(?:scripts|tools)\/[A-Za-z0-9._/-]+\.(?:mjs|cjs|js)\b/gu)) {
    if (!existsSync(path.join(root, match[0]))) {
      failures.push(`${at(match.index)}：提到的脚本路径「${match[0]}」在仓库里不存在。`);
    }
  }
  return failures;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options === null) {
    console.error('用法：node scripts/check-commands-docs.mjs [--root <目录>]');
    return 2;
  }
  const { root } = options;
  if (!existsSync(root)) {
    console.error(`用法错误：目录 ${root} 不存在。`);
    return 2;
  }
  const argsPath = path.join(root, ...ARGS_RELATIVE.split('/'));
  const skillsDir = path.join(root, ...SKILLS_DIR_RELATIVE.split('/'));
  if (!existsSync(argsPath)) {
    console.error(`commands:check：找不到 ${ARGS_RELATIVE}，命令表没有来源。`);
    return 1;
  }
  if (!existsSync(skillsDir)) {
    console.error(`commands:check：找不到 ${SKILLS_DIR_RELATIVE}/，没有说明书可对账。`);
    return 1;
  }

  const extracted = extractCommandTable(await readFile(argsPath, 'utf8'));
  if (extracted.error !== undefined) {
    console.error(`commands:check：${extracted.error}`);
    return 1;
  }
  const table = extracted.table;

  const files = (await listSkillFiles(skillsDir)).sort();
  if (files.length === 0) {
    console.error(`commands:check：${SKILLS_DIR_RELATIVE}/ 下一份 SKILL.md 都没有。`);
    return 1;
  }

  const failures = [];
  let invocationCount = 0;
  for (const file of files) {
    const relativeName = path.relative(root, file).split(path.sep).join('/');
    const content = await readFile(file, 'utf8');
    invocationCount += [...content.matchAll(/`psb[ ][^`\n]*`/gu)].length;
    failures.push(...checkSkillFile(relativeName, content, table, skillsDir, root));
  }

  if (failures.length > 0) {
    console.error('commands:check 失败：说明书与命令表对不上（只查存在性，不查语义）：');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    console.error(`共 ${failures.length} 处，涉及 ${files.length} 份说明书。`);
    return 1;
  }
  console.log(
    `commands:check 通过：${files.length} 份说明书、${invocationCount} 条 psb 示例，` +
      '命令名/参数名/卡名/脚本路径全部与 args.ts 命令表对上。',
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  process.exitCode = await main(process.argv.slice(2));
}
