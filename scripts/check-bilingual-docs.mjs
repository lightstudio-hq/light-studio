#!/usr/bin/env node
/**
 * 双语核心文档配对核对脚本。
 *
 * 核对三类核心双语文档集合成对存在、有效正文非空（> 50 字符）且互不缺配对：
 *   1. 根目录：`README.md` <-> `README.zh-CN.md`，`CONTRIBUTING.md` <-> `CONTRIBUTING.zh-CN.md`；
 *   2. 摄影师建站指南：`.agents/skills/` 下全部子目录的 `SKILL.md` <-> `SKILL.en.md`（且 >= 19 对）；
 *   3. 核心规格手册：`docs/specs/*.md`（排除 `*.en.md`）<-> 同级 `*.en.md`（禁止孤儿 `.en.md`）。
 *
 * 用法：node scripts/check-bilingual-docs.mjs [--root <目录>]
 * 退出码：0 全部成对通过；1 缺配对/孤儿文件/正文过短；2 用法错误。
 */
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIN_BODY_LENGTH = 51;
const MIN_SKILL_PAIRS = 19;

const ROOT_PAIRS = [
  ['README.md', 'README.zh-CN.md'],
  ['CONTRIBUTING.md', 'CONTRIBUTING.zh-CN.md'],
];

function parseArgs(argv) {
  const options = { root: process.cwd(), help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') {
      const value = argv[index + 1];
      if (value === undefined) {
        return { error: '--root 后面要跟一个目录。' };
      }
      options.root = path.resolve(value);
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      return { error: `不认识的参数：${arg}` };
    }
  }
  return { options };
}

function stripFrontmatter(markdown) {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') {
    return normalized;
  }
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      return lines.slice(index + 1).join('\n');
    }
  }
  return normalized;
}

async function checkNonEmptyMarkdown(filePath, relativePath, failures) {
  if (!existsSync(filePath)) {
    failures.push(`缺少文件：${relativePath}`);
    return false;
  }
  const info = await stat(filePath).catch(() => null);
  if (info === null || !info.isFile()) {
    failures.push(`不是普通文件：${relativePath}`);
    return false;
  }
  const content = await readFile(filePath, 'utf8');
  const bodyLength = stripFrontmatter(content).trim().length;
  if (bodyLength < MIN_BODY_LENGTH) {
    failures.push(`有效正文过短或为空（需 > 50 字符，实际 ${bodyLength} 字符）：${relativePath}`);
    return false;
  }
  return true;
}

async function checkRootPairs(root, failures) {
  let pairCount = 0;
  for (const [primaryRel, secondaryRel] of ROOT_PAIRS) {
    const primaryOk = await checkNonEmptyMarkdown(
      path.join(root, primaryRel),
      primaryRel,
      failures,
    );
    const secondaryOk = await checkNonEmptyMarkdown(
      path.join(root, secondaryRel),
      secondaryRel,
      failures,
    );
    if (primaryOk && secondaryOk) {
      pairCount += 1;
    }
  }
  return pairCount;
}

function extractFrontmatterVersion(markdown) {
  const normalized = markdown.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/u.exec(normalized);
  if (match === null) {
    return null;
  }
  const versionMatch = /^version:\s*(.+?)\s*$/mu.exec(match[1]);
  if (versionMatch === null) {
    return null;
  }
  const value = versionMatch[1].trim();
  return value.length > 0 ? value : null;
}

async function checkSkillPairs(root, failures) {
  const skillsRel = '.agents/skills';
  const skillsDir = path.join(root, ...skillsRel.split('/'));
  if (!existsSync(skillsDir)) {
    failures.push(`缺少目录：${skillsRel}/`);
    return 0;
  }
  const entries = (await readdir(skillsDir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  );
  const subdirs = entries.filter((entry) => entry.isDirectory());
  let pairCount = 0;

  for (const dir of subdirs) {
    const zhRel = `${skillsRel}/${dir.name}/SKILL.md`;
    const enRel = `${skillsRel}/${dir.name}/SKILL.en.md`;
    const zhPath = path.join(skillsDir, dir.name, 'SKILL.md');
    const enPath = path.join(skillsDir, dir.name, 'SKILL.en.md');
    const zhOk = await checkNonEmptyMarkdown(zhPath, zhRel, failures);
    const enOk = await checkNonEmptyMarkdown(enPath, enRel, failures);
    if (zhOk && enOk) {
      const zhVersion = extractFrontmatterVersion(await readFile(zhPath, 'utf8'));
      const enVersion = extractFrontmatterVersion(await readFile(enPath, 'utf8'));
      if (zhVersion === null || enVersion === null) {
        failures.push(
          `技能卡前置元数据缺少 version 字段：${zhRel}=${zhVersion ?? '缺失'}，${enRel}=${enVersion ?? '缺失'}`,
        );
      } else if (zhVersion !== enVersion) {
        failures.push(`技能卡双语版本不一致：${zhRel} (${zhVersion}) !== ${enRel} (${enVersion})`);
      } else {
        pairCount += 1;
      }
    }
  }

  if (subdirs.length < MIN_SKILL_PAIRS) {
    failures.push(
      `${skillsRel}/ 下子目录数量不足：要求至少 ${MIN_SKILL_PAIRS} 对，实际只有 ${subdirs.length} 个子目录。`,
    );
  }
  return pairCount;
}

async function checkSpecPairs(root, failures) {
  const specsRel = 'docs/specs';
  const specsDir = path.join(root, ...specsRel.split('/'));
  if (!existsSync(specsDir)) {
    failures.push(`缺少目录：${specsRel}/`);
    return 0;
  }
  const entries = (await readdir(specsDir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  );
  const mdFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.md'));
  const zhNames = new Set();
  const enNames = new Set();

  for (const entry of mdFiles) {
    if (entry.name.endsWith('.en.md')) {
      enNames.add(entry.name.slice(0, -'.en.md'.length));
    } else {
      zhNames.add(entry.name.slice(0, -'.md'.length));
    }
  }

  if (zhNames.size === 0) {
    failures.push(`${specsRel}/ 下没有任何中文规格原稿（*.md）。`);
    return 0;
  }

  let pairCount = 0;
  for (const base of [...zhNames].sort((a, b) => a.localeCompare(b, 'en'))) {
    const zhRel = `${specsRel}/${base}.md`;
    const enRel = `${specsRel}/${base}.en.md`;
    const zhOk = await checkNonEmptyMarkdown(path.join(specsDir, `${base}.md`), zhRel, failures);
    const enOk = await checkNonEmptyMarkdown(path.join(specsDir, `${base}.en.md`), enRel, failures);
    if (zhOk && enOk) {
      pairCount += 1;
    }
  }

  for (const base of [...enNames].sort((a, b) => a.localeCompare(b, 'en'))) {
    if (!zhNames.has(base)) {
      failures.push(
        `发现孤儿英文规格文件（缺少同级中文原稿 ${specsRel}/${base}.md）：${specsRel}/${base}.en.md`,
      );
    }
  }

  return pairCount;
}

export async function runCheck(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error !== undefined) {
    console.error(`用法错误：${parsed.error}`);
    console.error('用法：node scripts/check-bilingual-docs.mjs [--root <目录>]');
    return 2;
  }
  const { options } = parsed;
  if (options.help) {
    console.log('用法：node scripts/check-bilingual-docs.mjs [--root <目录>]');
    return 0;
  }
  if (!existsSync(options.root)) {
    console.error(`用法错误：目录 ${options.root} 不存在。`);
    return 2;
  }
  const rootInfo = await stat(options.root).catch(() => null);
  if (rootInfo === null || !rootInfo.isDirectory()) {
    console.error(`用法错误：${options.root} 不是目录。`);
    return 2;
  }

  const failures = [];
  const rootPairs = await checkRootPairs(options.root, failures);
  const skillPairs = await checkSkillPairs(options.root, failures);
  const specPairs = await checkSpecPairs(options.root, failures);

  if (failures.length > 0) {
    console.error('docs:bilingual:check 失败：');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    console.error(`共发现 ${failures.length} 处双语配对问题。`);
    return 1;
  }

  console.log(
    `docs:bilingual:check 通过：根目录 ${rootPairs} 对、建站指南 ${skillPairs} 对、核心规格 ${specPairs} 对全部成对完整。`,
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  process.exitCode = await runCheck(process.argv.slice(2));
}
