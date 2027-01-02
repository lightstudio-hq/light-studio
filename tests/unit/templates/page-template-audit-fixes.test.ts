import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { PageComposition } from '../../../packages/core-schema/src/index.js';
import { createProjectBlocksReader } from '../../../packages/project-io/src/index.js';
import { validatePreviewResources } from '../../../packages/templates/src/block-load.js';
import { BlockPreviewSchema } from '../../../packages/templates/src/block-manifest.js';
import {
  hasNestedInteractiveNode,
  prepareBlockMarkup,
} from '../../../packages/templates/src/block-render.js';
import {
  buildThemeTokensCss,
  buildThemeTokensSnapshot,
  computeManifestDigest,
  createBlockRegistry,
  inspectCssScope,
  loadBlock,
  loadProductionFamilyCatalog,
  loadProjectBlock,
  loadStyleFamily,
  loadTemplate,
  sanitizePrototypeCss,
  sanitizePrototypeFragmentHtml,
  scopeCss,
  validateCustomBlockScript,
} from '../../../packages/templates/src/index.js';
import { namespaceHtml } from '../../../packages/templates/src/namespace-html.js';
import { reinstanceBlock } from '../../../packages/templates/src/reinstance-block.js';
import {
  FAMILY_ID,
  MemoryResourceSource,
  buildBlock,
  firstVariant,
  setupFamily,
  validFamilyManifest,
} from './block-helpers.js';
import {
  CONTRACT_VERSION,
  removeTempDir,
  validManifestJson,
  writeTemplateFixture,
} from './helpers.js';

const COMP_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

async function withTempDir(prefix: string, run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeProjectCustomBlock(
  root: string,
  options: {
    readonly id: string;
    readonly html?: string;
    readonly css?: string;
    readonly manifestRaw?: string;
    readonly preview?: Record<string, string>;
  },
): Promise<void> {
  const dir = join(root, 'blocks', options.id, '1.0.0');
  await mkdir(dir, { recursive: true });
  const html = options.html ?? '<div class="box"><p>{{text.title}}</p></div>';
  const css = options.css ?? '.box { color: inherit; }';
  await writeFile(join(dir, 'index.html'), html, 'utf8');
  await writeFile(join(dir, 'style.css'), css, 'utf8');
  if (options.manifestRaw !== undefined) {
    await writeFile(join(dir, 'block.json'), options.manifestRaw, 'utf8');
    return;
  }
  const manifest = {
    manifestVersion: 1,
    renderContractVersion: 3,
    id: options.id,
    version: '1.0.0',
    name: { 'zh-CN': options.id },
    pageKinds: ['home'],
    inputs: [{ name: 'title', type: 'text', required: false, role: 'content', localizable: true }],
    ...(options.preview === undefined ? {} : { preview: options.preview }),
    variants: [
      {
        id: 'default',
        name: { 'zh-CN': '默认' },
        files: { html: { path: 'index.html' }, css: { path: 'style.css' } },
        paramsSchema: { type: 'object', properties: {}, additionalProperties: false },
      },
    ],
  };
  await writeFile(join(dir, 'block.json'), JSON.stringify(manifest), 'utf8');
}

function makeComposition(overrides?: Partial<PageComposition>): PageComposition {
  return {
    schemaVersion: 1,
    id: COMP_ID,
    version: '1.0.0',
    styleFamilyId: FAMILY_ID,
    name: { 'zh-CN': '测试组合' },
    preview: '',
    pageKinds: ['home'],
    entries: [
      {
        key: 'entry-1',
        blockId: 'fixture-block-1',
        blockVersion: '1.0.0',
        variantId: 'default',
        params: {},
        bindingSlots: {},
      },
    ],
    chrome: { navigation: 'neutral', footer: 'neutral' },
    ...overrides,
  };
}

describe('PT-08 & PT-72.1: script-guard hardening and logger.write false-positive fix', () => {
  it('blocks all 7 audited bypass vectors', () => {
    const pocs = [
      `export function init({ root }) { const k = "inner" + "HTML"; root[k] = "<a href=https://evil.example>x</a>"; }`,
      `export function init({ root }) { const c = "con" + "structor"; const F = root.addEventListener[c]; F("return 1")(); }`,
      `export function init({ root }) { root.addEventListener("click", (e) => { const f = "fe" + "tch"; e.view[f]("https://evil.example"); }); }`,
      `export function init({ root }) { const v = "default" + "View"; const f = "fe" + "tch"; root.getRootNode()[v][f]("https://evil.example"); }`,
      `export function init({ root }) { const c = "coo" + "kie"; return root.getRootNode()[c]; }`,
      `export function init({ root }) { Object.assign(root, { innerHTML: "<p>x</p>" }); }`,
      `export function init() { const c = "alert(1)"; setTimeout(c, 0); }`,
    ];
    for (const source of pocs) {
      const result = validateCustomBlockScript(source);
      expect(result.ok, source).toBe(false);
    }
  });

  it('blocks dynamic key fallbacks, dynamic Object.assign, document aliases, and member timers', () => {
    const blocked = [
      `export function init({ root }) { let k = "inner"; k += "HTML"; root[k] = "x"; }`,
      `export function init({ root, params }) { Object.assign(root, params); }`,
      `export function init({ root, params }) { root.addEventListener("click", (e) => { e.view[params.k]("https://evil.example"); }); }`,
      `export function init() { window.setTimeout("alert(1)", 0); }`,
      `export function init() { const d = document; d.write("<p>x</p>"); }`,
      `export function init({ root }) { root.ownerDocument.write("<p>x</p>"); }`,
      `export function init({ root }) { root.getRootNode().writeln("<p>x</p>"); }`,
      `export function init({ params }) { setTimeout(params.cb, 0); }`,
      `export function init() { const c = "alert(1)"; setInterval(c, 100); }`,
      `export function init({ root, params }) { return root.addEventListener[params.k]; }`,
    ];
    for (const source of blocked) {
      const result = validateCustomBlockScript(source);
      expect(result.ok, source).toBe(false);
    }
  });

  it('allows plain logger.write, array indexing, known function timers, and plain Object.assign', () => {
    const allowed = [
      `export function init() { const logger = { write(msg) { return msg; } }; return logger.write("ok"); }`,
      `export function init({ inputs }) { const items = Array.isArray(inputs.items) ? inputs.items : []; const i = 0; return items[i]; }`,
      `export function init() { const onTick = () => {}; setTimeout(onTick, 10); }`,
      `export function init() { function step() {} setInterval(step, 20); }`,
      `export function init() { const opts = Object.assign({}, { once: true }); return opts; }`,
      `export function init() { const logger = Object.assign({}, { write(v) { return v; } }); return logger.write("ok"); }`,
      `export function init({ root }) { Object.assign(root.dataset, { ready: "1" }); }`,
    ];
    for (const source of allowed) {
      const result = validateCustomBlockScript(source);
      expect(
        result.ok,
        result.ok ? source : `${source}: ${JSON.stringify(result.violations)}`,
      ).toBe(true);
    }
  });
});

describe('PT-09: <template> forbidden in custom blocks and content walked defensively', () => {
  it('rejects <template> in custom block HTML', async () => {
    await withTempDir('psb-tpl-03-', async (root) => {
      await writeProjectCustomBlock(root, {
        id: 'tpl-block',
        html: '<div><template><script>alert(1)</script><iframe src="https://evil.example"></iframe></template></div>',
      });
      const result = await loadProjectBlock(
        createProjectBlocksReader(root),
        { blockId: 'tpl-block', version: '1.0.0', variantId: 'default' },
        { officialBlockIds: new Set() },
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.diagnostics[0]?.params['reason']).toBe('forbidden-html-tag');
    });
  });

  it('walks template.content in namespaceHtml, hasNestedInteractiveNode, and prepareBlockMarkup', () => {
    const ns = namespaceHtml(
      '<div><template><script>alert(1)</script><p id="dup">a</p></template><p id="dup">b</p></div>',
      { blockId: 'b', resource: 'index.html', instanceId: 'i-1' },
    );
    expect(ns.ok).toBe(false);

    const nsStyle = namespaceHtml('<div><template><style>body{}</style></template></div>', {
      blockId: 'b',
      resource: 'index.html',
      instanceId: 'i-1',
    });
    expect(nsStyle.ok).toBe(false);

    expect(
      hasNestedInteractiveNode({
        tagName: 'div',
        childNodes: [
          {
            tagName: 'template',
            content: {
              childNodes: [
                {
                  tagName: 'a',
                  attrs: [{ name: 'href', value: '#x' }],
                  childNodes: [{ tagName: 'button' }],
                },
              ],
            },
          },
        ],
      }),
    ).toBe(true);

    const nestedBuilt = buildBlock({
      html: '<div id="x"><template><a href="#x"><button>go</button></a></template></div>',
      css: 'div { color: inherit; }',
    });
    const nestedViaMarkup = prepareBlockMarkup(
      {
        manifest: nestedBuilt.manifest,
        variant: firstVariant(nestedBuilt.manifest),
        html: nestedBuilt.files['index.html']!,
        css: nestedBuilt.files['style.css']!,
        files: [],
      },
      { instanceId: 'i-1', items: [] },
    );
    expect(nestedViaMarkup.ok).toBe(false);
    if (!nestedViaMarkup.ok) {
      expect(nestedViaMarkup.diagnostics[0]?.params['reason']).toBe('nested-interactive');
    }

    const built = buildBlock({
      html: '<div><template><script>alert(1)</script><iframe src="https://evil.example"></iframe></template></div>',
      css: 'div { color: inherit; }',
    });
    const rendered = prepareBlockMarkup(
      {
        manifest: built.manifest,
        variant: firstVariant(built.manifest),
        html: built.files['index.html']!,
        css: built.files['style.css']!,
        files: [],
      },
      { instanceId: 'i-1', items: [] },
    );
    expect(rendered.ok).toBe(false);
  });
});

describe('PT-30: validateCustomHtml blocks unsafe/remote ping, background, data, longdesc, cite', () => {
  it('rejects remote tracking URLs across additional URL attributes', async () => {
    const cases: Array<[string, string]> = [
      ['ping-single', '<a href="https://ok.example" ping="https://tracker.example">go</a>'],
      ['ping-multi', '<a href="#top" ping="/ok https://tracker.example/hit">go</a>'],
      ['bg-attr', '<table background="https://tracker.example/p.png"><tr><td>x</td></tr></table>'],
      ['data-attr', '<div data="https://tracker.example/d">x</div>'],
      ['longdesc-attr', '<img src="./ok.webp" alt="x" longdesc="https://tracker.example/l" />'],
      ['cite-attr', '<blockquote cite="https://tracker.example/c">x</blockquote>'],
    ];
    await withTempDir('psb-tpl-06-', async (root) => {
      for (const [id, html] of cases) {
        await writeProjectCustomBlock(root, { id, html });
        const res = await loadProjectBlock(
          createProjectBlocksReader(root),
          { blockId: id, version: '1.0.0', variantId: 'default' },
          { officialBlockIds: new Set() },
        );
        expect(res.ok, id).toBe(false);
        if (!res.ok) {
          expect(res.diagnostics[0]?.params['reason'], id).toBe('unsafe-html-url');
        }
      }
      await writeProjectCustomBlock(root, {
        id: 'safe-rel',
        html: '<a href="https://ok.example" ping="/track"><blockquote cite="#note">ok</blockquote></a>',
      });
      const okRes = await loadProjectBlock(
        createProjectBlocksReader(root),
        { blockId: 'safe-rel', version: '1.0.0', variantId: 'default' },
        { officialBlockIds: new Set() },
      );
      expect(okRes.ok).toBe(true);
    });
  });
});

describe('PT-32 & PT-33: scopeCss keyframes restriction, case-insensitive attr block, @container namespacing', () => {
  it('rewrites @keyframes names only in animation/animation-name declarations', () => {
    const css = [
      '@keyframes center { from { opacity: 0; } to { opacity: 1; } }',
      '@keyframes fade { from { opacity: 0; } to { opacity: 1; } }',
      '.box { text-align: center; animation: center 1s ease; }',
      '.box::before { content: "fade"; animation-name: fade; }',
    ].join('\n');
    const scoped = scopeCss(css, { blockId: 'b', instanceId: 'i-1', resource: 'style.css' });
    expect(scoped.ok).toBe(true);
    if (scoped.ok) {
      expect(scoped.value.css).toContain('text-align: center');
      expect(scoped.value.css).toContain('content: "fade"');
      expect(scoped.value.css).toContain('animation: i-1-center 1s ease');
      expect(scoped.value.css).toContain('animation-name: i-1-fade');
    }
    const inspected = inspectCssScope(css, { instanceId: 'i-1' });
    expect(inspected.ok).toBe(true);
    if (inspected.ok) {
      expect(inspected.scoped.css).toContain('text-align: center');
      expect(inspected.scoped.css).toContain('content: "fade"');
    }
  });

  it('blocks uppercase data-psb-instance/root selectors and namespaces container queries', () => {
    expect(
      scopeCss('[DATA-PSB-INSTANCE="other"] { color: red; }', {
        blockId: 'b',
        instanceId: 'i-1',
        resource: 'style.css',
      }).ok,
    ).toBe(false);
    expect(
      scopeCss('[DATA-PSB-ROOT="other"] { color: red; }', {
        blockId: 'b',
        instanceId: 'i-1',
        resource: 'style.css',
      }).ok,
    ).toBe(false);

    const css = [
      '.wrap { container-name: card; }',
      '.short { container: sidebar / inline-size; }',
      '.none { container: none / inline-size; }',
      '@container card (min-width: 400px) { .box { color: red; } }',
      '@container (min-width: 300px) { .box { color: blue; } }',
    ].join('\n');
    const scoped = scopeCss(css, { blockId: 'b', instanceId: 'i-1', resource: 'style.css' });
    expect(scoped.ok).toBe(true);
    if (!scoped.ok) return;
    expect(scoped.value.css).toContain('container-name: i-1-card');
    expect(scoped.value.css).toContain('container: i-1-sidebar / inline-size');
    expect(scoped.value.css).toContain('container: none / inline-size');
    expect(scoped.value.css).toContain('@container i-1-card (min-width: 400px)');
    expect(scoped.value.css).toContain('@container (min-width: 300px)');
  });
});

describe('PT-34: prototype-sanitize handles image-set, quote-aware @import, escaped quotes, and inline style', () => {
  it('sanitizes all 4 verified prototype CSS/HTML cases cleanly', () => {
    const imgSet = sanitizePrototypeCss(
      'div{background-image:image-set("https://evil.example/a.png" 1x);}',
    );
    expect(imgSet).not.toContain('https://evil.example');
    expect(imgSet).toContain('none');

    for (const fn of ['-webkit-image-set', 'image', 'src']) {
      const out = sanitizePrototypeCss(
        `div{background-image:${fn}("https://evil.example/a.png");}`,
      );
      expect(out, fn).not.toContain('https://evil.example');
    }

    const dataImport = sanitizePrototypeCss('@import "data:text/css;base64,YWJj";a{color:red}');
    expect(dataImport).toBe('a{color:red}');

    const escapedQuote = sanitizePrototypeCss(
      'a{content:"\\""} @import "https://evil.example/a.css";',
    );
    expect(escapedQuote).toContain('content:"\\""');
    expect(escapedQuote).not.toContain('@import');
    expect(escapedQuote).not.toContain('evil.example');

    const inlineHtml = sanitizePrototypeFragmentHtml(
      '<div style="background:url(https://evil.example/t.png)">ok</div>',
    );
    expect(inlineHtml).not.toContain('https://evil.example');
    expect(inlineHtml).toContain('background:none');
  });
});

describe('PT-35: reinstanceBlock rewrites every token in multi-ID attributes and CSS selectors', () => {
  it('rewrites space and whitespace separated ID tokens consistently in HTML and CSS', () => {
    const html =
      '<div data-psb-instance="i-1" data-psb-root="i-1" aria-labelledby="i-1--a\ti-1--b" headers="i-1--a i-1--b"><span id="i-1--a" data-psb-instance="i-1"></span><span id="i-1--b" data-psb-instance="i-1"></span></div>';
    const css = '[aria-labelledby="i-1--a i-1--b"][headers="i-1--a\ti-1--b"]{color:red;}';
    const res = reinstanceBlock(html, css, 'i-2', 'fixture');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.html).toContain('aria-labelledby="i-2--a i-2--b"');
    expect(res.value.html).toContain('headers="i-2--a i-2--b"');
    expect(res.value.css).toContain('[aria-labelledby="i-2--a i-2--b"]');
    expect(res.value.css).toContain('[headers="i-2--a i-2--b"]');
    expect(res.value.css).not.toContain('i-1--');
  });
});

describe('PT-36: composition validation for optional paramsSchema, required slots, BOM, and UTF-8', () => {
  it('accepts variants omitting optional paramsSchema and rejects extra params or missing/downgraded required inputs', async () => {
    const builtNoSchema = buildBlock();
    delete firstVariant(builtNoSchema.manifest).paramsSchema;
    const compNoSchema = makeComposition();
    const okHandle = await setupFamily({
      blocks: [{ build: builtNoSchema }],
      family: (f) => {
        f.provenance.status = 'approved';
        f.compositions.push({
          id: compNoSchema.id,
          version: compNoSchema.version,
          digest: computeManifestDigest(compNoSchema),
        });
      },
      extraFiles: {
        [`compositions/${compNoSchema.id}.json`]: `\uFEFF${JSON.stringify(compNoSchema)}`,
      },
    });
    try {
      const cat = await loadProductionFamilyCatalog(okHandle.source);
      expect(cat.ok).toBe(true);
      if (!cat.ok) return;
      expect(cat.value?.compositions).toHaveLength(1);
    } finally {
      await okHandle.cleanup();
    }

    // Missing required input
    const builtReq = buildBlock();
    builtReq.manifest.inputs = [
      { name: 'gallery', type: 'works', required: true, role: 'content', localizable: false },
    ];
    const missingReqComp = makeComposition();
    const missingReqHandle = await setupFamily({
      blocks: [{ build: builtReq }],
      family: (f) => {
        f.provenance.status = 'approved';
        f.compositions.push({
          id: missingReqComp.id,
          version: missingReqComp.version,
          digest: computeManifestDigest(missingReqComp),
        });
      },
      extraFiles: { [`compositions/${missingReqComp.id}.json`]: JSON.stringify(missingReqComp) },
    });
    try {
      const reg = await createBlockRegistry(missingReqHandle.source);
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;
      expect(reg.value.listCompositions()).toEqual([]);
      expect(reg.value.diagnostics[0]?.params['reason']).toBe('required-input-missing');
    } finally {
      await missingReqHandle.cleanup();
    }

    // Downgraded slot.required
    const downgradedComp = makeComposition({
      entries: [
        {
          key: 'entry-1',
          blockId: 'fixture-block-1',
          blockVersion: '1.0.0',
          variantId: 'default',
          params: {},
          bindingSlots: { gallery: { type: 'works', required: false } },
        },
      ],
    });
    const downgradedHandle = await setupFamily({
      blocks: [{ build: builtReq }],
      family: (f) => {
        f.provenance.status = 'approved';
        f.compositions.push({
          id: downgradedComp.id,
          version: downgradedComp.version,
          digest: computeManifestDigest(downgradedComp),
        });
      },
      extraFiles: { [`compositions/${downgradedComp.id}.json`]: JSON.stringify(downgradedComp) },
    });
    try {
      const reg = await createBlockRegistry(downgradedHandle.source);
      expect(reg.ok).toBe(true);
      if (!reg.ok) return;
      expect(reg.value.listCompositions()).toEqual([]);
      expect(reg.value.diagnostics[0]?.params['reason']).toBe('binding-slots-invalid');
    } finally {
      await downgradedHandle.cleanup();
    }

    // Invalid UTF-8 bytes in composition JSON
    const mem = new MemoryResourceSource();
    const fam = validFamilyManifest();
    fam.compositions.push({ id: COMP_ID, version: '1.0.0', digest: 'a'.repeat(64) });
    fam.digest = computeManifestDigest(fam);
    mem.addFile('family.json', JSON.stringify(fam));
    mem.addFile(`compositions/${COMP_ID}.json`, new Uint8Array([0xff, 0xfe, 0x00]));
    const regUtf8 = await createBlockRegistry(mem);
    expect(regUtf8.ok).toBe(true);
    if (regUtf8.ok) {
      expect(regUtf8.value.diagnostics[0]?.params['reason']).toBe('encoding');
    }
  });
});

describe('PT-37: non-object JSON manifests return schema (not io) and accept UTF-8 BOM', () => {
  it('returns reason=schema for null/scalar/array block.json in official and project loaders', async () => {
    for (const payload of ['null', '42', '[]']) {
      const handle = await setupFamily({ blocks: [{ build: buildBlock() }] });
      try {
        await writeFile(
          join(handle.root, 'blocks', 'fixture-block-1', '1.0.0', 'block.json'),
          payload,
          'utf8',
        );
        const res = await loadBlock(handle.source, {
          blockId: 'fixture-block-1',
          version: '1.0.0',
        });
        expect(res.ok, payload).toBe(false);
        if (!res.ok) {
          expect(res.diagnostics[0]?.params['reason'], payload).toBe('schema');
        }
      } finally {
        await handle.cleanup();
      }

      await withTempDir('psb-tpl-13-', async (root) => {
        await writeProjectCustomBlock(root, { id: 'bad-json', manifestRaw: payload });
        const res = await loadProjectBlock(
          createProjectBlocksReader(root),
          { blockId: 'bad-json', version: '1.0.0', variantId: 'default' },
          { officialBlockIds: new Set() },
        );
        expect(res.ok, payload).toBe(false);
        if (!res.ok) {
          expect(res.diagnostics[0]?.params['reason'], payload).toBe('schema');
        }
      });
    }
  });

  it('accepts UTF-8 BOM on family.json, block.json, and template.json', async () => {
    const built = buildBlock();
    built.manifest.digest = computeManifestDigest(built.manifest);
    const fam = validFamilyManifest();
    fam.blocks.push({
      id: built.manifest.id,
      version: built.manifest.version,
      digest: built.manifest.digest,
    });
    fam.digest = computeManifestDigest(fam);
    const mem = new MemoryResourceSource();
    mem.addFile('family.json', `\uFEFF${JSON.stringify(fam)}`);
    mem.addFile(
      'blocks/fixture-block-1/1.0.0/block.json',
      `\uFEFF${JSON.stringify(built.manifest)}`,
    );
    for (const [name, content] of Object.entries(built.files)) {
      mem.addFile(`blocks/fixture-block-1/1.0.0/${name}`, content);
    }
    const famRes = await loadStyleFamily(mem);
    expect(famRes.ok).toBe(true);
    const blockRes = await loadBlock(mem, { blockId: 'fixture-block-1', version: '1.0.0' });
    expect(blockRes.ok).toBe(true);

    const created: string[] = [];
    try {
      const tplDir = await writeTemplateFixture(created, {
        manifestText: `\uFEFF${JSON.stringify(validManifestJson())}`,
      });
      const tplRes = await loadTemplate(tplDir, { renderContractVersion: CONTRACT_VERSION });
      expect(tplRes.ok).toBe(true);
    } finally {
      for (const dir of created) await removeTempDir(dir);
    }
  });
});

describe('PT-38: legacy loadTemplate enforces realpath containment and regular files', () => {
  it('blocks symlink escapes for styles and renderer.mjs and ignores directory renderer.mjs', async () => {
    const created: string[] = [];
    try {
      const dir = await writeTemplateFixture(created);
      await mkdir(join(dir, 'renderer.mjs'));
      const resDir = await loadTemplate(dir, { renderContractVersion: CONTRACT_VERSION });
      expect(resDir.ok).toBe(true);
      if (resDir.ok) {
        expect(resDir.value.rendererScript).toBeUndefined();
      }

      const outsideCss = join(dirname(dir), 'psb-outside-style.css');
      const outsideJs = join(dirname(dir), 'psb-outside-renderer.mjs');
      await writeFile(outsideCss, '.evil { color: red; }', 'utf8');
      await writeFile(outsideJs, 'export default () => "";', 'utf8');
      try {
        await rm(join(dir, 'styles', 'main.css'));
        await rm(join(dir, 'renderer.mjs'), { recursive: true, force: true });
        try {
          await symlink(outsideCss, join(dir, 'styles', 'main.css'), 'file');
          await symlink(outsideJs, join(dir, 'renderer.mjs'), 'file');
        } catch {
          return;
        }
        const escaped = await loadTemplate(dir, { renderContractVersion: CONTRACT_VERSION });
        expect(escaped.ok).toBe(false);
        if (!escaped.ok) {
          expect(escaped.diagnostics[0]?.code).toBe('template.style_missing');
        }
        // Restore valid style and verify escaped renderer.mjs is ignored.
        await rm(join(dir, 'styles', 'main.css'));
        await writeFile(join(dir, 'styles', 'main.css'), '.ok { color: var(--ink); }', 'utf8');
        const escapedRenderer = await loadTemplate(dir, {
          renderContractVersion: CONTRACT_VERSION,
        });
        expect(escapedRenderer.ok).toBe(true);
        if (escapedRenderer.ok) {
          expect(escapedRenderer.value.rendererScript).toBeUndefined();
        }
      } finally {
        await rm(outsideCss, { force: true });
        await rm(outsideJs, { force: true });
      }
    } finally {
      for (const dir of created) await removeTempDir(dir);
    }
  });
});

describe('PT-39: theme-tokens-snapshot cascade matches buildThemeTokensCss', () => {
  it('lets active site theme override family default tokens', () => {
    const familyTokens = {
      definitions: {},
      defaults: { '--psb-bg': '#ff0000', '--psb-custom': '12px' },
    };
    const snapshot = buildThemeTokensSnapshot({ palette: 'paper' }, familyTokens);
    const css = buildThemeTokensCss({ palette: 'paper' }, familyTokens);
    expect(css.indexOf('--psb-bg:#ff0000')).toBeLessThan(css.indexOf('--psb-bg:#F7F5F0'));
    expect(snapshot.cssVariables['--psb-bg']).toBe('#F7F5F0');
    expect(snapshot.cssVariables['--psb-custom']).toBe('12px');
    expect(snapshot.familyTokens['--psb-bg']).toBe('#ff0000');
  });
});

describe('PT-72.3: BlockPreviewSchema and validatePreviewResources enforce .webp thumbnails', () => {
  it('rejects non-.webp thumbnail extensions while accepting .webp', async () => {
    expect(BlockPreviewSchema.safeParse({ thumbnail: 'thumb.png' }).success).toBe(false);
    expect(BlockPreviewSchema.safeParse({ thumbnailDark: 'thumb.jpg' }).success).toBe(false);
    expect(BlockPreviewSchema.safeParse({ thumbnailLight: 'thumb.svg' }).success).toBe(false);
    expect(BlockPreviewSchema.safeParse({ thumbnail: 'thumb.webp' }).success).toBe(true);
    expect(BlockPreviewSchema.safeParse({ thumbnailDark: 'THUMB.WEBP' }).success).toBe(true);

    const mem = new MemoryResourceSource();
    const err = await validatePreviewResources(
      mem,
      'mem://v3-root',
      'blocks/demo/1.0.0',
      'blocks/demo/1.0.0/block.json',
      'demo',
      [{ thumbnailDark: 'thumb.png' }],
    );
    expect(err).toMatchObject({
      code: 'block.resource_invalid',
      params: { reason: 'invalid-path', resource: 'thumb.png' },
    });
    expect(
      await validatePreviewResources(
        mem,
        'mem://v3-root',
        'blocks/demo/1.0.0',
        'blocks/demo/1.0.0/block.json',
        'demo',
        [{ thumbnailDark: 'thumb.webp' }],
      ),
    ).toBeNull();
  });
});

describe('B-2: sanitizePrototypeCss ordering, comment-padded url(), and srcset/imagesrcset/ping stripping', () => {
  it('prevents </style> breakout after @import stripping and handles nested @import', () => {
    const breakout = sanitizePrototypeCss(
      '</@import;style><script src="data:text/javascript,alert(1)"></script>',
    );
    expect(breakout.toLowerCase()).not.toContain('</style');
    expect(breakout).toContain('<\\/style');

    const nestedImport = sanitizePrototypeCss(
      '@imp@import;ort "https://evil.example/a.css"; .card { color: red; }',
    );
    expect(nestedImport).not.toContain('@import');
    expect(nestedImport).not.toContain('evil.example');
    expect(nestedImport).toContain('.card { color: red; }');
  });

  it('rejects comment-padded, modifier-suffixed, and unclosed url() values while allowing safe local urls', () => {
    const unsafeCases = [
      'div{background:url(/* */"https://evil.example/track.png");}',
      'div{background:url("https://evil.example/track.png"/* */);}',
      'div{background:url(/* */https://evil.example/track.png/* */);}',
      'div{background:url("https://evil.example/track.png" cross-origin(anonymous));}',
      'div{background:url("https://evil.example/track.png);}',
      'div{background:url(/* unclosed "https://evil.example/track.png");}',
    ];
    for (const css of unsafeCases) {
      const sanitized = sanitizePrototypeCss(css);
      expect(sanitized, css).not.toContain('evil.example');
      expect(sanitized, css).toContain('none');
    }

    const safeCommentLocal = sanitizePrototypeCss('div{background:url(/* */"./local.webp"/* */);}');
    expect(safeCommentLocal).toContain('./local.webp');
  });

  it('strips srcset, imagesrcset, and ping in sanitizePrototypeFragmentHtml', () => {
    const out = sanitizePrototypeFragmentHtml(
      '<img src="data:image/png;base64,AAAA" srcset="https://evil.example/a.png 2x" imagesrcset="https://evil.example/b.png 2x" /><a href="https://ok.example" ping="https://evil.example/hit">ok</a>',
    );
    expect(out).not.toContain('srcset');
    expect(out).not.toContain('imagesrcset');
    expect(out).not.toContain('ping');
    expect(out).not.toContain('evil.example');
    expect(out).toContain('href="https://ok.example"');
  });
});

describe('B-3: SVG SMIL elements and non-anchor href/xlink:href external URLs are blocked across custom block, render, and prototype sanitizers', () => {
  it('blocks SVG SMIL tags and external non-anchor href/xlink:href in loadProjectBlock, prepareBlockMarkup, and sanitizePrototypeFragmentHtml', async () => {
    const smilPayloads: Array<[string, string]> = [
      [
        'smil-set',
        '<svg><a href="https://ok.example"><set attributeName="href" to="javascript:alert(1)"/><rect width="10" height="10"/></a></svg>',
      ],
      [
        'smil-animate',
        '<svg><rect width="10" height="10"><animate attributeName="x" from="0" to="10" dur="1s"/></rect></svg>',
      ],
      [
        'smil-transform',
        '<svg><rect width="10" height="10"><animateTransform attributeName="transform" type="rotate" from="0" to="90" dur="1s"/></rect></svg>',
      ],
      [
        'smil-motion',
        '<svg><circle r="5"><animateMotion path="M0,0 L10,10" dur="1s"><mpath href="#p"/></animateMotion></circle></svg>',
      ],
    ];

    await withTempDir('psb-b3-smil-', async (root) => {
      for (const [id, html] of smilPayloads) {
        await writeProjectCustomBlock(root, { id, html });
        const loaded = await loadProjectBlock(
          createProjectBlocksReader(root),
          { blockId: id, version: '1.0.0', variantId: 'default' },
          { officialBlockIds: new Set() },
        );
        expect(loaded.ok, id).toBe(false);
        if (!loaded.ok) {
          expect(loaded.diagnostics[0]?.params['reason'], id).toBe('forbidden-html-tag');
        }

        const built = buildBlock({ html, css: 'svg { display: block; }' });
        const rendered = prepareBlockMarkup(
          {
            manifest: built.manifest,
            variant: firstVariant(built.manifest),
            html: built.files['index.html']!,
            css: built.files['style.css']!,
            files: [],
          },
          { instanceId: 'i-smil', items: [] },
        );
        expect(rendered.ok, `prepareBlockMarkup:${id}`).toBe(false);

        const sanitized = sanitizePrototypeFragmentHtml(html);
        expect(sanitized.toLowerCase(), `sanitize:${id}`).not.toMatch(
          /<(?:set|animate|animatetransform|animatemotion|mpath)\b/u,
        );
      }

      for (const [id, html] of [
        ['svg-ext-href', '<svg><image href="https://evil.example/track.png" /></svg>'],
        ['svg-ext-xlink', '<svg><image xlink:href="https://evil.example/track.png" /></svg>'],
        ['anchor-ext-xlink', '<svg><a xlink:href="https://evil.example/out"><rect/></a></svg>'],
      ] as const) {
        await writeProjectCustomBlock(root, { id, html });
        const loaded = await loadProjectBlock(
          createProjectBlocksReader(root),
          { blockId: id, version: '1.0.0', variantId: 'default' },
          { officialBlockIds: new Set() },
        );
        expect(loaded.ok, id).toBe(false);
        if (!loaded.ok) {
          expect(loaded.diagnostics[0]?.params['reason'], id).toBe('unsafe-html-url');
        }

        const sanitized = sanitizePrototypeFragmentHtml(html);
        expect(sanitized, `sanitize:${id}`).not.toContain('evil.example');
      }

      // Safe <a href="https://..."> and local <svg><use href="#icon"/></svg> remain allowed
      await writeProjectCustomBlock(root, {
        id: 'safe-svg-anchor',
        html: '<a href="https://ok.example"><svg><defs><path id="icon" d="M0 0"/></defs><use href="#icon"/></svg></a>',
      });
      const okLoaded = await loadProjectBlock(
        createProjectBlocksReader(root),
        { blockId: 'safe-svg-anchor', version: '1.0.0', variantId: 'default' },
        { officialBlockIds: new Set() },
      );
      expect(okLoaded.ok).toBe(true);
      const okSanitized = sanitizePrototypeFragmentHtml(
        '<a href="https://ok.example"><svg><use href="#icon"/></svg></a>',
      );
      expect(okSanitized).toContain('href="https://ok.example"');
      expect(okSanitized).toContain('href="#icon"');
    });
  });
});
