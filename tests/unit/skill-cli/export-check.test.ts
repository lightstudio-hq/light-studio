/**
 * 「检查导出网站」的两层测试（ADR-0090）：
 * 1. 纯扫描器：成品 HTML 的站内链接、src、srcset、picture source 与跳过类型；
 * 2. 命令层：复用正式产物判定与新鲜度，报告说清哪份产物、哪些页面、哪个目标。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  checkExportedSite,
  type ExportSiteValue,
} from '../../../packages/skill-cli/src/commands/export-check.js';
import { scanHtmlReferences } from '../../../packages/skill-cli/src/export-references.js';
import { createV2Site, makeDeps, removeDir, writeFormalDist, V2_LOCALE } from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeDir(dir);
});

const fileSet = (...paths: string[]): ReadonlySet<string> => new Set(paths);
const scan = (html: string, basePath = '', pagePath = 'index.html') =>
  scanHtmlReferences(html, {
    locale: V2_LOCALE,
    pagePath,
    basePath,
    files: fileSet(
      `${V2_LOCALE}/index.html`,
      `${V2_LOCALE}/about/index.html`,
      `${V2_LOCALE}/assets/a.webp`,
      `${V2_LOCALE}/assets/b.webp`,
      `${V2_LOCALE}/assets/site.css`,
    ),
  });

describe('成品 HTML 引用扫描', () => {
  it('按相对路径与目录首页解析站内链接和图片', () => {
    const result = scan(
      '<a href="about/">关于</a><img src="assets/a.webp"><link rel="stylesheet" href="assets/site.css">',
    );
    expect(result.findings).toEqual([]);
    expect(result.checked).toBe(3);
  });

  it('扫描 srcset 与 picture 内实际使用的 source，忽略 picture 之外的 source', () => {
    const result = scan(
      '<picture><source srcset="assets/missing.webp 1x, assets/b.webp 2x"><img src="assets/a.webp"></picture>' +
        '<source srcset="assets/outside.webp">',
    );
    expect(result.findings.map((f) => f.target)).toEqual(['assets/missing.webp']);
    expect(result.findings[0]?.kind).toBe('missing-local-image');
  });

  it('外链、纯锚点、mailto 与 tel 按自身类型跳过；basePath 前缀被剥掉', () => {
    const result = scan(
      '<a href="https://example.com/x">外链</a><a href="HTTP://example.com/y">外链http</a><a href="//cdn.example/x">外链2</a>' +
        '<a href="#section">锚点</a><a href="mailto:a@b.c">邮件</a><a href="TEL:+86-138-0000-0000">电话</a><a href="/photos/about/">关于</a>',
      '/photos',
    );
    expect(result.findings).toEqual([]);
    expect(result.skipped).toEqual({ external: 3, anchor: 1, special: 2 });
    expect(result.checked).toBe(1);
  });

  it('拦截 javascript:/data:/vbscript:/file: 及空白控制字符注入的危险链接', () => {
    const result = scan(
      '<a href="javascript:alert(1)">js</a>' +
        '<a href="JAVASCRIPT:alert(2)">JS</a>' +
        '<a href="java\tscript:alert(3)">tab</a>' +
        '<a href="data:text/html,<script>1</script>">data</a>' +
        '<a href="vbscript:msgbox(1)">vbs</a>' +
        '<a href="file:///C:/secret.txt">file</a>',
    );
    expect(result.findings.map((finding) => finding.kind)).toEqual([
      'unsafe-external-url',
      'unsafe-external-url',
      'unsafe-external-url',
      'unsafe-external-url',
      'unsafe-external-url',
      'unsafe-external-url',
    ]);
    expect(result.findings.map((finding) => finding.target)).toEqual([
      'javascript:alert(1)',
      'JAVASCRIPT:alert(2)',
      'java\tscript:alert(3)',
      'data:text/html,<script>1</script>',
      'vbscript:msgbox(1)',
      'file:///C:/secret.txt',
    ]);
  });

  it('无 basePath 时绝对路径被单独指出', () => {
    const result = scan('<a href="/about/">关于</a>');
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'absolute-link-without-basepath', target: '/about/' }),
    ]);
  });

  it('多语言的 hreflang 相对路径跨语言目录解析', () => {
    const result = scanHtmlReferences(
      '<link rel="alternate" hreflang="en" href="../../en/about/">',
      {
        locale: 'zh-CN',
        pagePath: 'about/index.html',
        basePath: '',
        files: new Set(['zh-CN/about/index.html', 'en/about/index.html']),
      },
    );
    expect(result.findings).toEqual([]);
    expect(result.checked).toBe(1);
  });
});

describe('checkExportedSite 命令层', () => {
  async function fixture(name: string): Promise<string> {
    const dir = await createV2Site(name);
    dirs.push(dir);
    await writeFormalDist(dir, '0.0.0-test');
    return dir;
  }

  async function check(dir: string): Promise<ExportSiteValue> {
    const { deps } = makeDeps(dir);
    const outcome = await checkExportedSite(
      { cwd: dir, deps, json: true },
      { global: { root: dir, waitSeconds: 0, noCommit: true, quiet: true } },
    );
    expect(outcome.value).toBeDefined();
    return outcome.value as ExportSiteValue;
  }

  it('报告正式产物、buildId 与被检查的页面', async () => {
    const dir = await fixture('export-check-ok');
    const value = await check(dir);
    expect(value.status).toBe('ok');
    expect(value.findings).toEqual([]);
    expect(value.artifacts).toHaveLength(1);
    expect(value.artifacts[0]?.dir).toBe(`dist/${V2_LOCALE}`);
    expect(value.artifacts[0]?.buildId).toBe('01JD8Q2W3X4Y5Z6A7B8C9DEXP0');
    expect(value.counts.pages).toBeGreaterThan(0);
  });

  it('坏站内链接指到准确页面与目标（同步回填 sha256 保持产物自证一致）', async () => {
    const dir = await fixture('export-check-bad-link');
    const manifestPath = join(dir, 'dist', V2_LOCALE, 'site-manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      pages: { path: string; sha256: string }[];
    };
    const page = manifest.pages[0];
    expect(page).toBeDefined();
    const html = '<!doctype html><a href="missing-page/">坏链接</a>';
    await writeFile(join(dir, 'dist', V2_LOCALE, ...page!.path.split('/')), html, 'utf8');
    page!.sha256 = createHash('sha256').update(Buffer.from(html, 'utf8')).digest('hex');
    await writeFile(manifestPath, JSON.stringify(manifest), 'utf8');

    const value = await check(dir);
    expect(value.status).toBe('issues');
    expect(value.findings).toEqual([
      expect.objectContaining({
        kind: 'broken-local-link',
        from: page!.path,
        target: 'missing-page/',
      }),
    ]);
  });

  it('项目已改而产物未重建时给出 stale 与重新发布指引', async () => {
    const dir = await fixture('export-check-stale');
    const projectPath = join(dir, 'project.json');
    const project = JSON.parse(await readFile(projectPath, 'utf8')) as {
      site: { name: string };
    };
    project.site.name = '改过名的站点';
    await writeFile(projectPath, JSON.stringify(project), 'utf8');

    const value = await check(dir);
    expect(value.status).toBe('stale');
    expect(value.findings.map((finding) => finding.kind)).toContain('stale');
    expect(value.hint).toContain('第 2 步「发布」');
    expect(value.hint).toContain('构建预览');
  });

  it('没有正式产物时明确 dist-missing', async () => {
    const dir = await createV2Site('export-check-missing');
    dirs.push(dir);
    const { deps } = makeDeps(dir);
    const outcome = await checkExportedSite(
      { cwd: dir, deps, json: true },
      { global: { root: dir, waitSeconds: 0, noCommit: true, quiet: true } },
    );
    expect(outcome.failure).toEqual(
      expect.objectContaining({
        errorKind: 'precondition',
        precondition: { reason: 'dist-missing', path: 'dist' },
      }),
    );
  });
});
