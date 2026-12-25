import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');

function readRepoFile(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), 'utf8');
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe('build-server-bundle.mjs 产物契约', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'psb-server-bundle-'));

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
  });

  it('生成单文件 server.mjs（无 Vite、无绝对路径、保留 sharp external 与精简运行时依赖）', () => {
    const scriptPath = join(repoRoot, 'apps', 'studio', 'scripts', 'build-server-bundle.mjs');
    execFileSync(process.execPath, [scriptPath, '--out-dir', outDir, '--stage-sharp'], {
      cwd: repoRoot,
      stdio: 'pipe',
      timeout: 120_000,
    });

    const serverPath = join(outDir, 'server.mjs');
    expect(existsSync(serverPath)).toBe(true);
    const code = readFileSync(serverPath, 'utf8');
    expect(code.toLowerCase()).not.toContain(repoRoot.toLowerCase());
    expect(code.toLowerCase()).not.toContain(repoRoot.replaceAll('\\', '/').toLowerCase());
    for (const needle of [
      "import('vite')",
      'import("vite")',
      'from "vite"',
      "from 'vite'",
      'require("vite")',
      "require('vite')",
    ]) {
      expect(code).not.toContain(needle);
    }
    expect(code).toMatch(/from ["']sharp["']/u);

    const images = readdirSync(join(outDir, 'images')).filter((name) => name.endsWith('.webp'));
    expect(images.length).toBeGreaterThan(0);

    const pkg = JSON.parse(readFileSync(join(outDir, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    expect(pkg.name).toBe('@psb/skill-cli');
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+/u);

    const modulesDir = join(outDir, 'node_modules');
    expect(existsSync(join(modulesDir, 'sharp'))).toBe(true);
    const nativeFiles = collectFiles(join(modulesDir, '@img')).filter((f) => f.endsWith('.node'));
    expect(nativeFiles.length).toBeGreaterThan(0);
    for (const forbidden of [
      'electron',
      '@playwright/test',
      'typescript',
      'eslint',
      'vitest',
      'vite',
    ]) {
      expect(existsSync(join(modulesDir, forbidden))).toBe(false);
    }
  });
});

describe('生产部署资产与多架构 CI 静态安全基线', () => {
  it('Dockerfile 为两阶段非 root 精简镜像且不调用 serve.mjs', () => {
    const dockerfile = readRepoFile('deploy/Dockerfile');
    expect(dockerfile).toMatch(/FROM node:24-slim AS builder/u);
    expect(dockerfile).toMatch(/FROM node:24-slim AS runtime/u);
    expect(dockerfile).toContain('build-server-bundle.mjs --stage-sharp');
    expect(dockerfile).toContain('USER node');
    expect(dockerfile).toContain('PSB_UI_DIR=/app/ui');
    expect(dockerfile).toContain('PSB_PRODUCTION_STYLE_FAMILIES=/app/style-families');
    expect(dockerfile).toContain('PSB_RUNTIME_VENDORS=/app/runtime-vendors');
    expect(dockerfile).toContain('CMD ["node", "/app/server/server.mjs"]');
    expect(dockerfile).toContain('/api/health');
    expect(dockerfile).not.toContain('serve.mjs');
    expect(dockerfile).toContain('git config --system safe.directory /srv/psb/project');
    expect(dockerfile).toContain('chown -R node:node /srv/psb/project /srv/psb/web');
  });

  it('.dockerignore 排除开发与构建冗余目录', () => {
    const dockerignore = readRepoFile('.dockerignore');
    for (const entry of [
      '.git',
      '**/node_modules',
      'apps/desktop/release',
      'apps/studio/dist-server',
      'tests',
      'docs',
      '_local',
    ]) {
      expect(dockerignore).toContain(entry);
    }
  });

  it('docker-publish.yml 启用 QEMU 双架构与推前 amd64 健康冒烟', () => {
    const workflow = readRepoFile('.github/workflows/docker-publish.yml');
    expect(workflow).toContain('docker/setup-qemu-action@v3');
    expect(workflow).toContain('platforms: linux/amd64,linux/arm64');
    expect(workflow).toContain('http://127.0.0.1:4318/api/health');
    expect(workflow).toContain('docker rm -f psb-smoke');
    expect(workflow).toContain('runtimeMode !== "server"');
    expect(workflow).toContain('memoryRssBytes');
  });

  it('nginx.conf 与 Caddyfile.example 包含四项安全响应头、限流配置及 SSE/上传保护', () => {
    const nginx = readRepoFile('deploy/nginx.conf');
    for (const header of [
      'Strict-Transport-Security',
      'X-Content-Type-Options "nosniff"',
      'Referrer-Policy "strict-origin-when-cross-origin"',
      'X-Frame-Options "SAMEORIGIN"',
    ]) {
      expect(nginx.split(header).length - 1).toBeGreaterThanOrEqual(4);
    }
    expect(nginx).toContain('limit_req_zone');
    expect(nginx).toContain('limit_req_status 429');
    expect(nginx).toContain('location = /api/auth/login');
    expect(nginx).toContain('location = /api/auth/change-password');
    expect(nginx).toContain('location ^~ /api/mcp');
    expect(nginx).toContain('proxy_buffering off');
    expect(nginx).toContain('client_max_body_size 16m');
    // 兼容 Ubuntu 24.04 Nginx 1.24.0：花括号正则加双引号、单独声明 .mjs MIME、标注 http2 兼容写法、不重复输出 expires
    expect(nginx).toContain('listen 443 ssl http2;');
    expect(nginx).toContain('location ~* "^/(?:[a-z]{2}(?:-[A-Za-z0-9]{2,8})*/)?assets/.*\\.mjs$"');
    expect(nginx).toContain('text/javascript mjs;');
    expect(nginx).toContain(
      'location ~* "^/(?:[a-z]{2}(?:-[A-Za-z0-9]{2,8})*/)?assets/.*\\.(webp|avif|jpg|jpeg|png|gif|svg|ico|css|js|woff2|woff|ttf)$"',
    );
    const assetRegex =
      /^\/(?:[a-z]{2}(?:-[A-Za-z0-9]{2,8})*\/)?assets\/.*\.(webp|avif|jpg|jpeg|png|gif|svg|ico|css|js|woff2|woff|ttf)$/iu;
    expect(assetRegex.test('/zh-Hans/assets/photo.webp')).toBe(true);
    expect(assetRegex.test('/assets/logo.svg')).toBe(true);
    expect(assetRegex.test('/api/assets/x.png')).toBe(false);
    expect(nginx).toContain('location ~ "^/api/(?:upload|backup/restore)/[^/]+/commit$"');
    expect(nginx).toContain('location /api/ {');
    expect(nginx).not.toContain('location ^~ /api/ {');
    expect(nginx).not.toContain('expires 365d;');

    const caddy = readRepoFile('deploy/Caddyfile.example');
    for (const header of [
      'Strict-Transport-Security',
      'X-Content-Type-Options "nosniff"',
      'Referrer-Policy "strict-origin-when-cross-origin"',
      'X-Frame-Options "SAMEORIGIN"',
      '-Server',
    ]) {
      expect(caddy).toContain(header);
    }
    expect(caddy).toContain('handle /api/auth/login');
    expect(caddy).toContain('handle /api/mcp*');
    expect(caddy).toContain('flush_interval -1');
    expect(caddy).toContain('max_size 16MB');
  });

  it('Compose 与 PaaS 模板开启 no-new-privileges、日志轮转与精简路径变量', () => {
    for (const file of [
      'deploy/docker-compose.yml',
      'deploy/docker-compose.caddy.yml',
      'deploy/coolify-compose.yml',
      'deploy/dokploy-compose.yml',
    ]) {
      const content = readRepoFile(file);
      expect(content).toContain('no-new-privileges:true');
      expect(content).toContain("max-size: '10m'");
      expect(content).toContain("max-file: '3'");
      expect(content).toContain("PSB_UI_DIR: '/app/ui'");
      expect(content).toContain('PSB_MEDIA_CONCURRENCY');
      expect(content).toContain('/api/health');
    }
    expect(readRepoFile('deploy/.env.example')).toContain('PSB_MEDIA_CONCURRENCY=1');
  });

  it('backup-cron.sh 强制校验凭据权限、归档完整性与保留轮转且无硬编码密钥', () => {
    const script = readRepoFile('deploy/backup-cron.sh');
    expect(script).toContain('PSB_BACKUP_COOKIE_FILE');
    expect(script).toContain('PSB_BACKUP_PASSWORD_FILE');
    expect(script).toContain('check_secret_file_mode');
    expect(script.indexOf('check_secret_file_mode "$BACKUP_ENV_FILE"')).toBeGreaterThan(-1);
    expect(script.indexOf('check_secret_file_mode "$BACKUP_ENV_FILE"')).toBeLessThan(
      script.indexOf('. "$BACKUP_ENV_FILE"'),
    );
    expect(script).toContain('json_escape_string');
    expect(script).toContain('gzip -t');
    expect(script).toContain('PSB_BACKUP_KEEP');
    expect(script).toContain('/api/backup/archive');
    expect(script).not.toMatch(/password\s*[:=]\s*["'](?!\$|\$\()[^"']+["']/iu);
    expect(script).not.toMatch(/"password"\s*:\s*"(?!%s)[^"]+"/iu);
  });
});

describe('build-showcase-pages.mjs 运行时产物验证', () => {
  it('成功生成 .nojekyll、_headers、引导首页与双风格静态站点', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'psb-showcase-test-'));
    const outDir = join(tmpRoot, 'out');
    const workDir = join(tmpRoot, 'work');
    try {
      const scriptPath = join(repoRoot, 'scripts', 'build-showcase-pages.mjs');
      execFileSync(process.execPath, [scriptPath, '--out', outDir, '--work-dir', workDir], {
        cwd: repoRoot,
        stdio: 'pipe',
        timeout: 180_000,
      });

      expect(existsSync(join(outDir, '.nojekyll'))).toBe(true);
      for (const rel of [
        '_headers',
        'index.html',
        'swiss-editorial/index.html',
        'soft-minimal/index.html',
      ]) {
        const target = join(outDir, rel);
        expect(existsSync(target), rel).toBe(true);
        expect(readFileSync(target, 'utf8').trim().length, `${rel} non-empty`).toBeGreaterThan(0);
      }
      const headers = readFileSync(join(outDir, '_headers'), 'utf8');
      expect(headers).toContain('Content-Security-Policy:');
      expect(headers).toContain('X-Frame-Options: DENY');
      expect(headers).not.toMatch(/^\/\*\/.*assets/mu);
      const indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
      expect(indexHtml).toContain('./swiss-editorial/');
      expect(indexHtml).toContain('./soft-minimal/');
      expect(indexHtml).toMatch(/[1-9]\d* 正式板块/u);
      expect(indexHtml).not.toMatch(/(?:^|[^\d])0 正式板块/u);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 180_000);
});
