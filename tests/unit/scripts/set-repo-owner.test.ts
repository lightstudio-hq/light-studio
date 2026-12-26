import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'set-repo-owner.mjs');

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeFixtureTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'ls-set-owner-'));
  tempDirs.push(root);

  const files: Record<string, string> = {
    '.github/CODEOWNERS': '# keep @OWNER in comment\n* @OWNER\n/docs/specs/ @OWNER\n',
    '.github/ISSUE_TEMPLATE/config.yml': [
      'blank_issues_enabled: false',
      'contact_links:',
      '  - name: Security',
      '    url: https://github.com/OWNER/REPO/security/advisories/new',
      '  - name: Discussions',
      '    url: https://github.com/OWNER/REPO/discussions',
      '',
    ].join('\n'),
    'GOVERNANCE.md': '| Owner | ... | 一人，`@OWNER` |\n',
    'deploy/docker-compose.yml':
      'services:\n  light-studio:\n    image: ghcr.io/OWNER/lightstudio:latest\n',
    'deploy/docker-compose.caddy.yml':
      'services:\n  light-studio:\n    image: ghcr.io/OWNER/lightstudio:latest\n',
    'deploy/coolify-compose.yml':
      'services:\n  light-studio:\n    image: ghcr.io/OWNER/lightstudio:latest\n',
    'deploy/dokploy-compose.yml':
      'services:\n  light-studio:\n    image: ghcr.io/OWNER/lightstudio:latest\n',
    'apps/studio/src/ui/app/open-source-links.ts': [
      "export const LIGHTSTUDIO_REPO_OWNER = 'OWNER';",
      "export const LIGHTSTUDIO_REPO_NAME = 'lightstudio';",
      '',
    ].join('\n'),
    'apps/desktop/src/update.ts':
      "export const DEFAULT_UPDATE_MANIFEST_URL = 'https://github.com/OWNER/lightstudio/releases/latest/download/update-manifest.json';\n",
    'scripts/build-showcase-pages.mjs':
      '开源仓库：<a href="https://github.com/OWNER/lightstudio">OWNER/lightstudio</a>（GNU AGPL-3.0）\n',
    '.github/ISSUE_TEMPLATE/showcase_proposal.yml': [
      '- [guide](https://github.com/OWNER/lightstudio/blob/main/.github/skills/contrib-showcase-site/SKILL.md)',
      '- [ways](https://github.com/OWNER/lightstudio/blob/main/docs/contributing/ways-to-contribute.md)',
      '',
    ].join('\n'),
    '.github/workflows/release.yml':
      'const repoName = (process.env.GITHUB_REPOSITORY || "OWNER/lightstudio").trim();\n',
    'package.json': `${JSON.stringify(
      {
        name: 'lightstudio',
        license: 'AGPL-3.0-only',
        repository: { type: 'git', url: 'git+https://github.com/OWNER/lightstudio.git' },
        homepage: 'https://github.com/OWNER/lightstudio#readme',
        bugs: { url: 'https://github.com/OWNER/lightstudio/issues' },
      },
      null,
      2,
    )}\n`,
    'packages/core-schema/package.json': `${JSON.stringify(
      {
        name: '@psb/core-schema',
        license: 'AGPL-3.0-only',
        repository: {
          type: 'git',
          url: 'git+https://github.com/OWNER/lightstudio.git',
          directory: 'packages/core-schema',
        },
      },
      null,
      2,
    )}\n`,
    'apps/desktop/package.json': `${JSON.stringify(
      {
        name: '@psb/desktop',
        license: 'AGPL-3.0-only',
        repository: {
          type: 'git',
          url: 'git+https://github.com/OWNER/lightstudio.git',
          directory: 'apps/desktop',
        },
      },
      null,
      2,
    )}\n`,
  };

  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return root;
}

function runScript(args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

describe('scripts/set-repo-owner.mjs', () => {
  it('--dry-run 预览改动但不写盘', () => {
    const root = writeFixtureTree();
    const res = runScript([
      '--owner',
      'AliceStudio',
      '--repo',
      'lightstudio-app',
      '--dry-run',
      '--root',
      root,
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain('[dry-run]');
    expect(res.stdout).toContain('更新 15 个文件');
    expect(readFileSync(path.join(root, '.github/CODEOWNERS'), 'utf8')).toContain('* @OWNER');
    expect(readFileSync(path.join(root, 'deploy/docker-compose.yml'), 'utf8')).toContain(
      'ghcr.io/OWNER/lightstudio:latest',
    );
  });

  it('正常替换全部占位且对 GHCR 镜像自动小写，二次重复运行保持幂等', () => {
    const root = writeFixtureTree();
    const first = runScript([
      '--owner',
      'AliceStudio',
      '--repo',
      'LightStudio-Fork',
      '--root',
      root,
    ]);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain('更新 15 个文件');

    const codeowners = readFileSync(path.join(root, '.github/CODEOWNERS'), 'utf8');
    expect(codeowners).toContain('# keep @OWNER in comment');
    expect(codeowners).toContain('* @AliceStudio');
    expect(codeowners).toContain('/docs/specs/ @AliceStudio');

    const issueCfg = readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/config.yml'), 'utf8');
    expect(issueCfg).toContain(
      'https://github.com/AliceStudio/LightStudio-Fork/security/advisories/new',
    );
    expect(issueCfg).toContain('https://github.com/AliceStudio/LightStudio-Fork/discussions');

    expect(readFileSync(path.join(root, 'GOVERNANCE.md'), 'utf8')).toContain('`@AliceStudio`');
    expect(readFileSync(path.join(root, 'deploy/docker-compose.yml'), 'utf8')).toContain(
      'ghcr.io/alicestudio/lightstudio-fork:latest',
    );
    expect(readFileSync(path.join(root, 'deploy/docker-compose.caddy.yml'), 'utf8')).toContain(
      'ghcr.io/alicestudio/lightstudio-fork:latest',
    );
    expect(readFileSync(path.join(root, 'deploy/coolify-compose.yml'), 'utf8')).toContain(
      'ghcr.io/alicestudio/lightstudio-fork:latest',
    );
    expect(readFileSync(path.join(root, 'deploy/dokploy-compose.yml'), 'utf8')).toContain(
      'ghcr.io/alicestudio/lightstudio-fork:latest',
    );
    expect(readFileSync(path.join(root, 'apps/desktop/src/update.ts'), 'utf8')).toContain(
      'https://github.com/AliceStudio/LightStudio-Fork/releases/latest/download/update-manifest.json',
    );
    expect(readFileSync(path.join(root, 'scripts/build-showcase-pages.mjs'), 'utf8')).toContain(
      'https://github.com/AliceStudio/LightStudio-Fork">AliceStudio/LightStudio-Fork<',
    );
    expect(
      readFileSync(path.join(root, '.github/ISSUE_TEMPLATE/showcase_proposal.yml'), 'utf8'),
    ).toContain(
      'https://github.com/AliceStudio/LightStudio-Fork/blob/main/.github/skills/contrib-showcase-site/SKILL.md',
    );
    expect(readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8')).toContain(
      '(process.env.GITHUB_REPOSITORY || "AliceStudio/LightStudio-Fork")',
    );

    const links = readFileSync(
      path.join(root, 'apps/studio/src/ui/app/open-source-links.ts'),
      'utf8',
    );
    expect(links).toContain("LIGHTSTUDIO_REPO_OWNER = 'AliceStudio'");
    expect(links).toContain("LIGHTSTUDIO_REPO_NAME = 'LightStudio-Fork'");

    const rootPkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      repository: { url: string };
      homepage: string;
      bugs: { url: string };
    };
    expect(rootPkg.repository.url).toBe('git+https://github.com/AliceStudio/LightStudio-Fork.git');
    expect(rootPkg.homepage).toBe('https://github.com/AliceStudio/LightStudio-Fork#readme');
    expect(rootPkg.bugs.url).toBe('https://github.com/AliceStudio/LightStudio-Fork/issues');

    const second = runScript([
      '--owner',
      'AliceStudio',
      '--repo',
      'LightStudio-Fork',
      '--root',
      root,
    ]);
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toContain('更新 0 个文件');
  });

  it('缺失或非法参数时退出码为 2', () => {
    const root = writeFixtureTree();
    expect(runScript(['--repo', 'lightstudio', '--root', root]).status).toBe(2);
    expect(runScript(['--owner', 'alice', '--root', root]).status).toBe(2);
    expect(
      runScript(['--owner', 'bad/owner', '--repo', 'lightstudio', '--root', root]).status,
    ).toBe(2);
    expect(runScript(['--owner', 'alice', '--repo', 'bad repo', '--root', root]).status).toBe(2);
    expect(runScript(['--owner', 'alice', '--repo', 'lightstudio', '--unknown']).status).toBe(2);
  });
});
