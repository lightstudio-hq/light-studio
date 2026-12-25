#!/usr/bin/env node
/**
 * 公开建仓前一键替换 GitHub 账号与仓库名占位符。
 *
 * 用法：
 *   node scripts/set-repo-owner.mjs --owner <github-owner> --repo <repo-name> [--dry-run] [--root <dir>]
 *
 * 退出码：0 成功（含 --dry-run）；2 参数不合法或缺少必要参数。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SLUG_PATTERN = /^[A-Za-z0-9_.-]+$/;

function parseArgs(argv) {
  const options = {
    owner: '',
    repo: '',
    dryRun: false,
    help: false,
    root: process.cwd(),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--help' || token === '-h') {
      options.help = true;
      return { options };
    }
    if (token === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (token === '--owner' || token.startsWith('--owner=')) {
      const value = token.startsWith('--owner=') ? token.slice('--owner='.length) : argv[++index];
      if (value === undefined || value.trim() === '') {
        return { error: '--owner 需要提供有效的 GitHub 用户名或组织名。' };
      }
      options.owner = value.trim();
      continue;
    }
    if (token === '--repo' || token.startsWith('--repo=')) {
      const value = token.startsWith('--repo=') ? token.slice('--repo='.length) : argv[++index];
      if (value === undefined || value.trim() === '') {
        return { error: '--repo 需要提供有效的仓库名。' };
      }
      options.repo = value.trim();
      continue;
    }
    if (token === '--root' || token.startsWith('--root=')) {
      const value = token.startsWith('--root=') ? token.slice('--root='.length) : argv[++index];
      if (value === undefined || value.trim() === '') {
        return { error: '--root 需要提供有效的目录路径。' };
      }
      options.root = path.resolve(value);
      continue;
    }
    return { error: `不支持的参数：${token}` };
  }

  if (options.owner === '') {
    return { error: '缺少必填参数 --owner <github-owner>。' };
  }
  if (options.repo === '') {
    return { error: '缺少必填参数 --repo <repo-name>。' };
  }
  if (!SLUG_PATTERN.test(options.owner)) {
    return { error: `--owner 格式不合法（仅允许字母、数字、_、.、-）：${options.owner}` };
  }
  if (!SLUG_PATTERN.test(options.repo)) {
    return { error: `--repo 格式不合法（仅允许字母、数字、_、.、-）：${options.repo}` };
  }
  return { options };
}

function listWorkspacePackageJsons(root) {
  const files = [];
  const rootPkg = path.join(root, 'package.json');
  if (existsSync(rootPkg)) {
    files.push(rootPkg);
  }
  for (const parent of ['packages', 'apps']) {
    const parentDir = path.join(root, parent);
    if (!existsSync(parentDir)) {
      continue;
    }
    for (const entry of readdirSync(parentDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    )) {
      if (!entry.isDirectory()) {
        continue;
      }
      const pkgFile = path.join(parentDir, entry.name, 'package.json');
      if (existsSync(pkgFile)) {
        files.push(pkgFile);
      }
    }
  }
  return files;
}

function updateCodeowners(text, owner) {
  return text
    .split('\n')
    .map((line) => {
      if (line.trimStart().startsWith('#')) {
        return line;
      }
      return line.replace(/@[A-Za-z0-9_.-]+/gu, `@${owner}`);
    })
    .join('\n');
}

function updateIssueConfig(text, owner, repo) {
  return text
    .replace(
      /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(security\/advisories\/new|discussions)/gu,
      `https://github.com/${owner}/${repo}/$1`,
    )
    .replace(/\bOWNER\/REPO\b/gu, `${owner}/${repo}`);
}

function updateGovernance(text, owner) {
  return text
    .replace(/@OWNER\b/gu, `@${owner}`)
    .replace(/(?<=一人，`)@[A-Za-z0-9_.-]+(?=`)/gu, `@${owner}`);
}

function updateDockerCompose(text, owner, repo) {
  const imageSlug = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
  return text.replace(/ghcr\.io\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/gu, `ghcr.io/${imageSlug}`);
}

function updatePackageJson(text, owner, repo) {
  const data = JSON.parse(text);
  const repoUrl = `git+https://github.com/${owner}/${repo}.git`;
  const homepageUrl = `https://github.com/${owner}/${repo}#readme`;
  const bugsUrl = `https://github.com/${owner}/${repo}/issues`;

  let changed = false;
  if (
    typeof data.repository === 'object' &&
    data.repository !== null &&
    !Array.isArray(data.repository)
  ) {
    if (data.repository.url !== repoUrl) {
      data.repository.url = repoUrl;
      changed = true;
    }
  } else if (typeof data.repository === 'string' && data.repository !== repoUrl) {
    data.repository = repoUrl;
    changed = true;
  }

  if (typeof data.homepage === 'string' && data.homepage !== homepageUrl) {
    data.homepage = homepageUrl;
    changed = true;
  }

  if (typeof data.bugs === 'object' && data.bugs !== null && !Array.isArray(data.bugs)) {
    if (typeof data.bugs.url === 'string' && data.bugs.url !== bugsUrl) {
      data.bugs.url = bugsUrl;
      changed = true;
    }
  } else if (typeof data.bugs === 'string' && data.bugs !== bugsUrl) {
    data.bugs = bugsUrl;
    changed = true;
  }

  if (!changed) {
    return text;
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

function updateOpenSourceLinks(text, owner, repo) {
  return text
    .replace(/(export const LIGHTSTUDIO_REPO_OWNER = )'[^']*';/u, `$1'${owner}';`)
    .replace(/(export const LIGHTSTUDIO_REPO_NAME = )'[^']*';/u, `$1'${repo}';`);
}

function updateDesktopUpdateManifestUrl(text, owner, repo) {
  return text.replace(
    /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases\/latest\/download\/update-manifest\.json/gu,
    `https://github.com/${owner}/${repo}/releases/latest/download/update-manifest.json`,
  );
}

function updateShowcasePagesScript(text, owner, repo) {
  return text.replace(
    /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+">([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)</gu,
    `https://github.com/${owner}/${repo}">${owner}/${repo}<`,
  );
}

function updateShowcaseProposalTemplate(text, owner, repo) {
  return text.replace(
    /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/blob\/main\//gu,
    `https://github.com/${owner}/${repo}/blob/main/`,
  );
}

function updateReleaseWorkflow(text, owner, repo) {
  return text.replace(
    /\(process\.env\.GITHUB_REPOSITORY\s*\|\|\s*"[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+"\)/gu,
    `(process.env.GITHUB_REPOSITORY || "${owner}/${repo}")`,
  );
}

export function applyRepoOwner({ root, owner, repo, dryRun = false }) {
  const targets = [
    {
      rel: '.github/CODEOWNERS',
      transform: (text) => updateCodeowners(text, owner),
    },
    {
      rel: '.github/ISSUE_TEMPLATE/config.yml',
      transform: (text) => updateIssueConfig(text, owner, repo),
    },
    {
      rel: 'GOVERNANCE.md',
      transform: (text) => updateGovernance(text, owner),
    },
    {
      rel: 'deploy/docker-compose.yml',
      transform: (text) => updateDockerCompose(text, owner, repo),
    },
    {
      rel: 'deploy/docker-compose.caddy.yml',
      transform: (text) => updateDockerCompose(text, owner, repo),
    },
    {
      rel: 'deploy/coolify-compose.yml',
      transform: (text) => updateDockerCompose(text, owner, repo),
    },
    {
      rel: 'deploy/dokploy-compose.yml',
      transform: (text) => updateDockerCompose(text, owner, repo),
    },
    {
      rel: 'apps/studio/src/ui/app/open-source-links.ts',
      transform: (text) => updateOpenSourceLinks(text, owner, repo),
    },
    {
      rel: 'apps/desktop/src/update.ts',
      transform: (text) => updateDesktopUpdateManifestUrl(text, owner, repo),
    },
    {
      rel: 'scripts/build-showcase-pages.mjs',
      transform: (text) => updateShowcasePagesScript(text, owner, repo),
    },
    {
      rel: '.github/ISSUE_TEMPLATE/showcase_proposal.yml',
      transform: (text) => updateShowcaseProposalTemplate(text, owner, repo),
    },
    {
      rel: '.github/workflows/release.yml',
      transform: (text) => updateReleaseWorkflow(text, owner, repo),
    },
  ];

  for (const pkgFile of listWorkspacePackageJsons(root)) {
    targets.push({
      rel: path.relative(root, pkgFile).split(path.sep).join('/'),
      transform: (text) => updatePackageJson(text, owner, repo),
    });
  }

  const changed = [];
  const unchanged = [];

  for (const target of targets) {
    const fullPath = path.join(root, ...target.rel.split('/'));
    if (!existsSync(fullPath)) {
      continue;
    }
    const original = readFileSync(fullPath, 'utf8');
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    const normalizedOriginal = original.replace(/\r\n/g, '\n');
    const normalizedNext = target.transform(normalizedOriginal);
    const next = newline === '\r\n' ? normalizedNext.replace(/\n/g, '\r\n') : normalizedNext;
    if (next !== original) {
      changed.push(target.rel);
      if (!dryRun) {
        writeFileSync(fullPath, next, 'utf8');
      }
    } else {
      unchanged.push(target.rel);
    }
  }

  return { changed, unchanged, dryRun };
}

export function runCli(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error !== undefined) {
    console.error(`参数错误：${parsed.error}`);
    console.error(
      '用法：node scripts/set-repo-owner.mjs --owner <github-owner> --repo <repo-name> [--dry-run] [--root <dir>]',
    );
    return 2;
  }
  const { options } = parsed;
  if (options.help) {
    console.log(
      '用法：node scripts/set-repo-owner.mjs --owner <github-owner> --repo <repo-name> [--dry-run] [--root <dir>]',
    );
    return 0;
  }
  if (!existsSync(options.root)) {
    console.error(`目录不存在：${options.root}`);
    return 2;
  }

  const result = applyRepoOwner(options);
  const prefix = result.dryRun ? '[dry-run] ' : '';
  console.log(
    `${prefix}目标仓库：${options.owner}/${options.repo}（更新 ${result.changed.length} 个文件，未变化 ${result.unchanged.length} 个文件）`,
  );
  for (const rel of result.changed) {
    console.log(`  ${result.dryRun ? '~' : '✔'} ${rel}`);
  }
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  process.exitCode = runCli(process.argv.slice(2));
}
