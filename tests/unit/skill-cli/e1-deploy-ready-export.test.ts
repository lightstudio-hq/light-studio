import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectV2Schema } from '../../../packages/core-schema/src/index.js';
import { readPageDocuments, writeTextAtomic } from '../../../packages/project-io/src/index.js';
import {
  checkExportedSite,
  type ExportSiteValue,
} from '../../../packages/skill-cli/src/commands/export-check.js';
import { scanHtmlReferences } from '../../../packages/skill-cli/src/export-references.js';
import {
  buildCloudflareHeaders,
  buildMultiLocaleGatewayHtml,
} from '../../../packages/skill-cli/src/export-scaffold.js';
import { main } from '../../../packages/skill-cli/src/main.js';
import { S5_PAGE, S5_WORK, savePage, syntheticFixture } from '../../support/block-build-fixture.js';
import { buildBlock, setupFamily } from '../templates/block-helpers.js';
import {
  createV2Site,
  makeDeps,
  removeDir,
  V2_LOCALE,
  V2_PAGE_ID,
  writeFormalDist,
} from './helpers.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await removeDir(dir);
  }
});

function readZip(bytes: Buffer): Map<string, Buffer> {
  const eocdSig = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocdSig).toBeGreaterThan(0);
  const entryCount = bytes.readUInt16LE(eocdSig + 10);
  let offset = bytes.readUInt32LE(eocdSig + 16);
  const out = new Map<string, Buffer>();
  for (let index = 0; index < entryCount; index += 1) {
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    out.set(name, method === 8 ? Buffer.from(inflateRawSync(data)) : Buffer.from(data));
    offset += 46 + nameLength;
  }
  return out;
}

describe('E1 Deploy-ready zero-config ZIP export & basePath cross-locale reference scan', () => {
  it('generates Cloudflare _headers for single-flat and multi-locale layouts', () => {
    const single = buildCloudflareHeaders('single-flat');
    expect(single).toContain('/assets/*\n  Cache-Control: public, max-age=31536000, immutable');
    expect(single).not.toContain('/:locale/assets/*');
    expect(single).toContain('/*.html\n  Cache-Control: no-cache');

    const multi = buildCloudflareHeaders('multi-locale');
    expect(multi).toContain(
      '/:locale/assets/*\n  Cache-Control: public, max-age=31536000, immutable',
    );
    expect(multi).not.toContain('/*/assets/*');
    expect(multi).toContain('/*/\n  Cache-Control: no-cache');

    for (const headersText of [single, multi]) {
      const rulePaths = headersText
        .split('\n')
        .filter((line) => line.length > 0 && !line.startsWith('  '));
      expect(rulePaths.length).toBeGreaterThan(0);
      for (const rulePath of rulePaths) {
        expect((rulePath.match(/\*/g) ?? []).length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('builds strict-CSP multi-locale gateway HTML without unsafe-inline or scripts', () => {
    const darkHtml = buildMultiLocaleGatewayHtml({
      siteName: 'Linshui <Gallery>',
      defaultLocale: 'zh-CN',
      locales: ['zh-CN', 'en', 'ja'],
      palette: 'darkroom',
    });
    expect(darkHtml).toContain('<meta http-equiv="refresh" content="0; url=./zh-CN/index.html">');
    expect(darkHtml).toContain('Linshui &lt;Gallery&gt;');
    expect(darkHtml).not.toContain('<script');
    expect(darkHtml).not.toContain('unsafe-inline');
    expect(darkHtml).toContain('简体中文');
    expect(darkHtml).toContain('English');
    expect(darkHtml).toContain('日本語');
    expect(darkHtml).toContain('href="./zh-CN/index.html" hreflang="zh-CN" lang="zh-CN"');

    const styleMatch = /<style>([\s\S]*?)<\/style>/u.exec(darkHtml);
    expect(styleMatch).not.toBeNull();
    const expectedHash = createHash('sha256').update(styleMatch![1]!, 'utf8').digest('base64');
    expect(darkHtml).toContain(`style-src-elem &#39;sha256-${expectedHash}&#39;`);

    const lightHtml = buildMultiLocaleGatewayHtml({
      siteName: 'Paper Studio',
      defaultLocale: 'en',
      locales: ['zh-CN', 'en'],
      palette: 'paper',
    });
    expect(lightHtml).toContain('data-psb-light="true"');
    expect(lightHtml).toContain('<meta http-equiv="refresh" content="0; url=./en/index.html">');
  });

  it('flattens single-locale ZIP at root with .nojekyll and _headers', async () => {
    const dir = await createV2Site('e1-single-flat');
    dirs.push(dir);
    await writeFormalDist(dir, '0.0.0-test');
    const outZip = join(dir, '..', 'e1-single-flat.zip');
    await rm(outZip, { force: true });

    const { deps, out } = makeDeps(dir);
    const code = await main(['export', '--root', dir, '--out', outZip], deps);
    const envelope = JSON.parse(out.join('')) as { ok: boolean; value?: { files: number } };
    expect(code).toBe(0);
    expect(envelope.ok).toBe(true);

    const unzipped = readZip(readFileSync(outZip));
    expect(unzipped.has('index.html')).toBe(true);
    expect(unzipped.has('site-manifest.json')).toBe(true);
    expect(unzipped.has('.nojekyll')).toBe(true);
    expect(unzipped.get('.nojekyll')?.byteLength).toBe(0);
    expect(unzipped.get('_headers')?.toString('utf8')).toBe(buildCloudflareHeaders('single-flat'));
    expect([...unzipped.keys()].some((k) => k.startsWith(`${V2_LOCALE}/`))).toBe(false);
    expect(envelope.value?.files).toBe(unzipped.size);
  });

  it('packages multi-locale ZIP with gateway index.html, .nojekyll, and multi-locale _headers', async () => {
    const dir = await createV2Site('e1-multi-zip');
    dirs.push(dir);
    const project = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as {
      addresses: Record<string, Record<string, string>>;
      site: { locales: string[]; sourceLocale: string };
    };
    project.site.locales = ['zh-CN', 'en'];
    project.site.sourceLocale = 'zh-CN';
    project.addresses = {
      'zh-CN': { [V2_PAGE_ID]: 'index' },
      en: { [V2_PAGE_ID]: 'index' },
    };
    await writeFile(join(dir, 'project.json'), JSON.stringify(project, null, 2) + '\n', 'utf8');
    const pageFile = join(dir, 'content', 'pages', `${V2_PAGE_ID}.md`);
    await writeFile(
      pageFile,
      readFileSync(pageFile, 'utf8').replace(/^kind: .*$/m, 'kind: home'),
      'utf8',
    );

    const buildDeps = makeDeps(dir);
    expect(await main(['build', '--root', dir, '--no-commit'], buildDeps.deps)).toBe(0);

    const outZip = join(dir, '..', 'e1-multi-zip.zip');
    await rm(outZip, { force: true });
    const expDeps = makeDeps(dir);
    const code = await main(['export', '--root', dir, '--out', outZip], expDeps.deps);
    const envelope = JSON.parse(expDeps.out.join('')) as { ok: boolean; value?: { files: number } };
    expect(code).toBe(0);
    expect(envelope.ok).toBe(true);

    const unzipped = readZip(readFileSync(outZip));
    expect(unzipped.has('index.html')).toBe(true);
    expect(unzipped.has('.nojekyll')).toBe(true);
    expect(unzipped.get('_headers')?.toString('utf8')).toBe(buildCloudflareHeaders('multi-locale'));
    expect(unzipped.has('zh-CN/index.html')).toBe(true);
    expect(unzipped.has('en/index.html')).toBe(true);
    const gateway = unzipped.get('index.html')?.toString('utf8') ?? '';
    expect(gateway).toContain('url=./zh-CN/index.html');
    expect(gateway).toContain('简体中文');
    expect(gateway).toContain('English');
    expect(envelope.value?.files).toBe(unzipped.size);
  });

  it('uses multi-locale layout when site declares multiple locales even if only 1 formal locale is built', async () => {
    const dir = await createV2Site('e1-partial-multi');
    dirs.push(dir);
    const project = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as {
      addresses: Record<string, Record<string, string>>;
      site: { locales: string[]; sourceLocale: string };
    };
    project.site.locales = [V2_LOCALE, 'en'];
    project.addresses[V2_LOCALE] = { [V2_PAGE_ID]: 'index' };
    await writeFile(join(dir, 'project.json'), JSON.stringify(project, null, 2) + '\n', 'utf8');
    const pageFile = join(dir, 'content', 'pages', `${V2_PAGE_ID}.md`);
    await writeFile(
      pageFile,
      readFileSync(pageFile, 'utf8').replace(/^kind: .*$/m, 'kind: home'),
      'utf8',
    );

    const buildDeps = makeDeps(dir);
    expect(
      await main(['build', '--root', dir, '--locale', V2_LOCALE, '--no-commit'], buildDeps.deps),
    ).toBe(0);

    const outZip = join(dir, '..', 'e1-partial-multi.zip');
    await rm(outZip, { force: true });
    const expDeps = makeDeps(dir);
    expect(await main(['export', '--root', dir, '--out', outZip], expDeps.deps)).toBe(0);

    const unzipped = readZip(readFileSync(outZip));
    expect(unzipped.has(`${V2_LOCALE}/index.html`)).toBe(true);
    expect(unzipped.has('index.html')).toBe(true);
    expect(unzipped.get('_headers')?.toString('utf8')).toBe(buildCloudflareHeaders('multi-locale'));
  });

  it('allows valid cross-locale links under basePath in scanHtmlReferences while still catching broken ones', () => {
    const files = new Set([
      'zh-CN/index.html',
      'zh-CN/about/index.html',
      'en/index.html',
      'en/about/index.html',
    ]);
    const valid = scanHtmlReferences(
      '<a href="/portfolio/en/about/">EN</a><a href="/portfolio/about/">ZH About</a>',
      { locale: 'zh-CN', pagePath: 'index.html', basePath: '/portfolio', files },
    );
    expect(valid.findings).toEqual([]);

    const broken = scanHtmlReferences('<a href="/portfolio/en/missing/">Missing</a>', {
      locale: 'zh-CN',
      pagePath: 'index.html',
      basePath: '/portfolio',
      files,
    });
    expect(broken.findings).toHaveLength(1);
    expect(broken.findings[0]?.kind).toBe('broken-local-link');
  });

  it('passes checkExportedSite with zero false-positives on multi-locale site with basePath and locale switcher', async () => {
    const root = await syntheticFixture('e1-basepath-check-export');
    dirs.push(root);

    const block = buildBlock({
      id: 'e1-check-block',
      html: '<div>{{#items}}<img src="{{item.image}}" alt="{{item.alt}}">{{/items}}</div>',
    });
    block.manifest.pageKinds = ['home', 'gallery'];
    block.manifest.inputs = [
      {
        name: 'content',
        type: 'works',
        required: true,
        role: 'content',
        localizable: false,
        expand: 'cover',
      },
    ];
    const family = await setupFamily({
      blocks: [{ build: block }],
      family: (m) => {
        m.provenance.status = 'approved';
      },
    });
    try {
      const project = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      project.site.basePath = '/portfolio';
      project.site.styleFamily = {
        id: family.family.id,
        version: family.family.version,
        digest: family.family.digest,
      };
      project.settings = { ...project.settings, localeSwitcher: 'header-dropdown' };
      await writeTextAtomic(join(root, 'project.json'), JSON.stringify(project, null, 2) + '\n');
      await cp(
        family.root,
        join(root, 'templates/style-families', family.family.id, family.family.version),
        { recursive: true },
      );
      const pageDoc = (await readPageDocuments(root)).find((doc) => doc.value.id === S5_PAGE);
      if (pageDoc?.kind !== 'v2') throw new Error('Expected v2 page');
      await savePage(root, {
        ...pageDoc.value,
        layout: {
          ...pageDoc.value.layout,
          blocks: [
            {
              source: 'design',
              instanceId: '01JD8Q2W3X4Y5Z6A7B8C9DF911',
              blockId: 'e1-check-block',
              blockVersion: '1.0.0',
              variantId: 'default',
              params: {},
              bindings: { content: { type: 'works', workIds: [S5_WORK] } },
            },
          ],
        },
      });
    } finally {
      await family.cleanup();
    }

    const buildDeps = makeDeps(root);
    expect(await main(['build', '--root', root, '--no-commit'], buildDeps.deps)).toBe(0);

    const checkDeps = makeDeps(root);
    const outcome = await checkExportedSite(
      { cwd: root, deps: checkDeps.deps, json: true },
      { global: { root, waitSeconds: 0, noCommit: true, quiet: true } },
    );
    const value = outcome.value as ExportSiteValue;
    expect(value.status).toBe('ok');
    expect(value.findings).toEqual([]);
  });
});
