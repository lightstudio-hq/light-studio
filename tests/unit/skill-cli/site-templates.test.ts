import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { assignTopic, deleteWork } from '../../../apps/studio/src/server/content.js';
import { checkExportedSite } from '../../../packages/skill-cli/src/commands/export-check.js';
import { applyImport, completePublicVariants } from '../../../apps/studio/src/server/import.js';
import {
  readFrontMatter,
  readPageDocuments,
  readProjectDocument,
  withProjectLock,
  writeFrontMatter,
} from '../../../packages/project-io/src/index.js';
import {
  SITE_TEMPLATE_RECIPES,
  assembleSiteTemplate,
} from '../../../packages/skill-cli/src/index.js';
import { assembleSiteTemplateSkeleton } from '../../../packages/skill-cli/src/site-templates.js';
import { main } from '../../../packages/skill-cli/src/main.js';
import { freshDir, makeDeps, REPO_ROOT, TYPICAL_FIXTURE } from './helpers.js';

const templateRoot = join(REPO_ROOT, 'apps', 'site-runtime', 'style-families');
const swissEditorialRoot = join(templateRoot, 'swiss-editorial');
const softMinimalRoot = join(templateRoot, 'soft-minimal');

it.each([
  { approvedCount: 0, roots: [] },
  { approvedCount: 1, roots: [swissEditorialRoot] },
  { approvedCount: 2, roots: [swissEditorialRoot, softMinimalRoot] },
])(
  'defaults to an editable blank site with $approvedCount approved families',
  async ({ roots }) => {
    const root = await freshDir('default-blank-template');
    const { deps, out, err } = makeDeps(root, { productionStyleFamilyRoots: roots });
    const args = ['init', '--root', root, '--name', '默认空白站', '--no-commit'];
    expect(await main(args, deps), out.join('') + err.join('')).toBe(0);

    const pages = await readPageDocuments(root);
    expect(pages.map((page) => page.value.kind)).toEqual(['home']);
    const [home] = pages;
    if (home?.kind !== 'v2') throw new Error('missing editable v2 home');
    const projectPath = join(root, 'project.json');
    const before = await readFile(projectPath, 'utf8');
    expect(await readProjectDocument(root)).toMatchObject({
      ok: true,
      value: {
        kind: 'v2',
        value: {
          site: { styleFamily: null },
          navigation: [],
          addresses: { zh: { [home.value.id]: 'index' } },
        },
      },
    });
    const title = '编辑后的摄影首页';
    const edited = writeFrontMatter({ ...home.value, title }, '');
    await writeFile(home.path, edited);
    expect(await main(args, deps), out.join('') + err.join('')).toBe(0);
    expect(JSON.parse(out.at(-1) ?? '')).toMatchObject({ value: { noop: true, created: [] } });
    expect(await readFile(projectPath, 'utf8')).toBe(before);
    expect(await readFile(home.path, 'utf8')).toBe(edited);
    expect((await readPageDocuments(root)).map((page) => page.value.title)).toEqual([title]);
    expect(
      await main(['build', '--root', root, '--no-commit'], deps),
      out.join('') + err.join(''),
    ).toBe(0);
    expect(await readFile(join(root, 'dist', 'zh', 'index.html'), 'utf8')).toContain(title);
  },
);

it('builds a blank site with zero approved resources', async () => {
  const root = await freshDir('blank-template');
  const { deps, out, err } = makeDeps(root, { productionStyleFamilyRoots: [] });
  expect(
    await main(
      ['init', '--root', root, '--name', '空白', '--site-template', 'blank', '--no-commit'],
      deps,
    ),
    out.join('') + err.join(''),
  ).toBe(0);
  expect(await readProjectDocument(root)).toMatchObject({
    ok: true,
    value: { kind: 'v2', value: { site: { styleFamily: null } } },
  });
  expect((await readPageDocuments(root)).map((page) => page.value.kind)).toEqual(['home']);
  expect(
    await main(['build', '--root', root, '--no-commit'], deps),
    out.join('') + err.join(''),
  ).toBe(0);
  expect(await readFile(join(root, 'dist', 'zh', 'index.html'), 'utf8')).toContain('<main');
  expect(await main(['verify', '--root', root], deps), out.at(-1)).toBe(0);
  expect(await main(['publish', '--root', root, '--no-commit'], deps), out.at(-1)).toBe(0);
  const recordPath = join(root, 'dist', 'zh', 'publish-record.json');
  const first = JSON.parse(await readFile(recordPath, 'utf8')) as { publishId: string };
  expect(first).toMatchObject({ previousPublishId: null, excluded: [] });
  expect(await main(['publish', '--root', root, '--no-commit'], deps), out.at(-1)).toBe(0);
  expect(JSON.parse(await readFile(recordPath, 'utf8'))).toMatchObject({
    previousPublishId: first.publishId,
  });
});

it('rejects unavailable resources before writing and retries with a single set of references', async () => {
  const root = await freshDir('portfolio-template');
  const args = [
    'init',
    '--root',
    root,
    '--name',
    '照片',
    '--site-template',
    'swiss-editorial-portfolio',
    '--no-commit',
  ];
  const { deps: incomplete } = makeDeps(root, { productionStyleFamilyRoots: [softMinimalRoot] });
  expect(await main(args, incomplete)).not.toBe(0);
  expect(await readdir(root)).toEqual([]);

  const { deps, out, err } = makeDeps(root, {
    productionStyleFamilyRoots: [swissEditorialRoot],
  });
  expect(await main(args, deps), out.join('') + err.join('')).toBe(0);
  const projectPath = join(root, 'project.json');
  const savedProject = await readFile(projectPath, 'utf8');
  expect(await main(['init', '--root', root, '--name', '照片', '--no-commit'], deps)).toBe(0);
  expect(JSON.parse(out.at(-1) ?? '')).toMatchObject({ value: { noop: true, created: [] } });
  expect(await readFile(projectPath, 'utf8')).toBe(savedProject);
  expect(await main(args, deps), out.join('') + err.join('')).toBe(0);
  const pages = await readPageDocuments(root);
  expect(pages.map((page) => page.value.kind).sort()).toEqual([
    'about',
    'detail-preset',
    'gallery',
    'gallery',
    'home',
  ]);
  const project = await readProjectDocument(root);
  expect(project.ok && project.value.kind === 'v2' && project.value.value.navigation).toHaveLength(
    3,
  );
  expect(
    JSON.parse(await readFile(join(root, 'content', 'collections.json'), 'utf8')),
  ).toHaveLength(2);
  expect(
    await main(['build', '--root', root, '--no-commit'], deps),
    out.join('') + err.join(''),
  ).toBe(0);
  const html = await readFile(join(root, 'dist', 'zh', 'index.html'), 'utf8');
  expect(html).toContain('street/index.html');
  expect(html).toContain('architecture/index.html');
  expect(html).toContain('about-contact/index.html');
  const aboutHtml = await readFile(join(root, 'dist', 'zh', 'about-contact', 'index.html'), 'utf8');
  expect(aboutHtml).toContain('<main');
  const exportCheck = await checkExportedSite(
    { cwd: root, deps, json: true },
    { global: { root, waitSeconds: 0, noCommit: true, quiet: true } },
  );
  expect(exportCheck.value).toMatchObject({ status: 'ok', findings: [] });
  const beforeDeletion = await readFile(join(root, 'content', 'collections.json'), 'utf8');
  const collections = JSON.parse(beforeDeletion) as { id: string }[];
  const first = collections[0];
  if (first === undefined) throw new Error('missing fixture collection');
  expect(
    await main(
      ['content', 'collection', 'delete', '--root', root, '--id', first.id, '--no-commit'],
      deps,
    ),
  ).not.toBe(0);
  expect(out.join('') + err.join('')).toContain('"collection.delete_blocked_by_page"');
  expect(await readFile(join(root, 'content', 'collections.json'), 'utf8')).toBe(beforeDeletion);
});

it('keeps topic membership and published links consistent through lock, bad reference, withdrawal, and deletion', async () => {
  const root = await freshDir('portfolio-topic-lifecycle');
  const photos = await freshDir('portfolio-topic-photos');
  await cp(
    join(
      TYPICAL_FIXTURE,
      'assets',
      'originals',
      '017f106070fc52d36283942ca5215e72bbf52dc864e8916fd84b39fbdb29fe07.png',
    ),
    join(photos, 'Topic sample.png'),
  );
  const { deps, out, err } = makeDeps(root, {
    productionStyleFamilyRoots: [swissEditorialRoot],
  });
  const init = [
    'init',
    '--root',
    root,
    '--name',
    '照片',
    '--site-template',
    'swiss-editorial-portfolio',
  ];
  expect(await main(init, deps), out.at(-1) ?? err.at(-1)).toBe(0);
  const writes: string[] = [];
  const studioDeps = {
    ...deps,
    onFilesWritten: (paths: readonly string[]) => writes.push(...paths),
  };
  const imported = await applyImport(
    root,
    { directory: photos, files: ['Topic sample.png'] },
    studioDeps,
  );
  if (!imported.ok) throw new Error(JSON.stringify(imported));
  expect(await completePublicVariants(root, imported.value.imported)).toEqual({
    completed: 1,
    failed: 0,
  });
  writes.length = 0;
  const index = join(root, 'content', 'collections.json');
  const projectPath = join(root, 'project.json');
  const originalIndex = await readFile(index, 'utf8');
  const originalProject = await readFile(projectPath, 'utf8');
  const [topic] = JSON.parse(originalIndex) as { id: string }[];
  const [asset] = imported.value.imported;
  if (topic === undefined || asset === undefined)
    throw new Error('missing topic or imported fixture');
  const selection = { collectionId: topic.id, mode: 'single' as const, ids: [asset.assetId] };
  const missingId = '01ZZZZZZZZZZZZZZZZZZZZZZZZ';
  const locked = await withProjectLock(root, { appVersion: deps.appVersion }, () =>
    assignTopic(root, selection, studioDeps),
  );
  expect(locked).toMatchObject({ ok: true, value: { ok: false, errorKind: 'locked' } });
  expect(await assignTopic(root, { ...selection, ids: [missingId] }, studioDeps)).toMatchObject({
    ok: false,
    precondition: { reason: 'not-found' },
  });
  expect(writes).toEqual([]);
  expect(await readFile(index, 'utf8')).toBe(originalIndex);
  expect(await readFile(projectPath, 'utf8')).toBe(originalProject);

  const assigned = await assignTopic(root, selection, studioDeps);
  expect(assigned.ok).toBe(true);
  if (!assigned.ok) throw new Error(JSON.stringify(assigned));
  const [workId] = assigned.value.workIds;
  if (workId === undefined) throw new Error('missing new work');
  expect(await assignTopic(root, selection, studioDeps)).toEqual(assigned);
  const dist = join(root, 'dist', 'zh');
  const street = join(dist, 'street', 'index.html');
  const architecture = join(dist, 'architecture', 'index.html');
  const project = await readProjectDocument(root);
  const slug =
    project.ok && project.value.kind === 'v2' ? project.value.value.addresses.zh?.[workId] : null;
  if (!slug) throw new Error('missing assigned work address');
  const workUrl = `${slug}/index.html`;
  const publish = () => main(['publish', '--root', root, '--no-commit'], deps);
  expect(await publish(), out.at(-1) ?? err.at(-1)).toBe(0);
  const withWork = await readFile(street, 'utf8');
  expect(withWork).toContain('Topic sample');
  expect(await readFile(architecture, 'utf8')).not.toContain('Topic sample');

  const originalPhoto = join(root, asset.originalPath);
  const photoBytes = await readFile(originalPhoto);
  const changedPhoto = Buffer.from(photoBytes);
  changedPhoto[changedPhoto.length - 1] = 0;
  if (changedPhoto.equals(photoBytes)) changedPhoto[changedPhoto.length - 1] = 1;
  await writeFile(originalPhoto, changedPhoto);
  expect(await publish()).toBe(1);
  expect(out.at(-1)).toContain('"media.sha256_mismatch"');
  expect(await readFile(street, 'utf8')).toBe(withWork);
  await writeFile(originalPhoto, photoBytes);

  const pages = await readPageDocuments(root);
  const page = pages.find((entry) => entry.kind === 'v2' && entry.value.title === '街头纪实');
  if (page?.kind !== 'v2') throw new Error('missing topic page');
  await writeFile(page.path, page.rawText.replaceAll(topic.id, missingId));
  expect(await publish()).not.toBe(0);
  expect(await readFile(street, 'utf8')).toBe(withWork);
  await writeFile(page.path, page.rawText);

  const workPath = join(root, 'content', 'works', `${workId}.md`);
  const frontmatter = readFrontMatter(await readFile(workPath, 'utf8')) as Record<string, unknown>;
  await writeFile(workPath, writeFrontMatter({ ...frontmatter, withdrawn: true }, ''));
  expect(
    await assignTopic(root, { ...selection, mode: 'works', ids: [missingId] }, studioDeps),
  ).toMatchObject({
    ok: false,
    precondition: { reason: 'not-found' },
  });
  expect(
    await assignTopic(root, { ...selection, mode: 'works', ids: [workId] }, studioDeps),
  ).toMatchObject({
    ok: true,
    value: { workIds: [workId] },
  });
  expect(await publish(), out.at(-1) ?? err.at(-1)).toBe(0);
  expect(await readFile(street, 'utf8')).not.toContain('Topic sample');
  expect(await readFile(join(dist, workUrl), 'utf8')).toContain('已撤下');
  expect(await deleteWork(root, workId, studioDeps)).toMatchObject({ ok: true });
  const collections = JSON.parse(await readFile(index, 'utf8')) as {
    id: string;
    workIds: string[];
  }[];
  expect(collections.find((entry) => entry.id === topic.id)?.workIds).toEqual([]);
  expect(await publish(), out.at(-1) ?? err.at(-1)).toBe(0);
  expect(await main(['verify', '--root', root], deps), out.at(-1) ?? err.at(-1)).toBe(0);
}, 90_000);

it.each([
  {
    id: 'swiss-editorial-portfolio',
    familyRoot: swissEditorialRoot,
    styleFamilyId: 'swiss-editorial',
    palette: 'paper',
    galleries: ['street', 'architecture'],
    homeBlockIds: [
      'hero-atelier-veil',
      'curatorial-chapter-index',
      'text-exhibition-statement',
      'fn-colophon-spec-note',
    ],
    homeMarkers: [
      'se-chapter-index',
      'se-fn-colophon',
      'data-psb-light="true"',
      'data-button-kit="minimal-rail"',
    ],
    detailMarker: 'det-archive-dossier',
  },
  {
    id: 'soft-minimal-gallery',
    familyRoot: softMinimalRoot,
    styleFamilyId: 'soft-minimal',
    palette: 'pure',
    galleries: ['stillness', 'spaces'],
    homeBlockIds: ['sm-open-stage', 'sm-pure-triptych', 'sm-cur-directory'],
    homeMarkers: [
      'sm-open-stage',
      'sm-pure-triptych',
      'sm-cur-directory',
      'data-psb-light="true"',
      'data-button-kit="editorial-pill"',
    ],
    detailMarker: 'sm-detail-inspect',
  },
  {
    id: 'darkroom-narrative',
    familyRoot: swissEditorialRoot,
    styleFamilyId: 'swiss-editorial',
    palette: 'darkroom',
    galleries: ['nocturnes', 'darkroom'],
    homeBlockIds: [
      'hero-letterbox-cinema',
      'scroll-sticky-prose-photo-beats',
      'curatorial-chapter-index',
      'fn-colophon-spec-note',
    ],
    homeMarkers: [
      'se-chapter-index',
      'se-fn-colophon',
      'data-psb-light="false"',
      'data-button-kit="curtain-fill"',
      'data-scroll-transition="curtain-reveal"',
      'data-scroll-transition="soft-glow"',
    ],
    detailMarker: 'det-darkroom-theater',
  },
  {
    id: 'swiss-exhibition-chronicle',
    familyRoot: swissEditorialRoot,
    styleFamilyId: 'swiss-editorial',
    palette: 'paper',
    galleries: ['spatial', 'chronicle'],
    homeBlockIds: ['hero-cinema-fold', 'photobook-spread', 'curatorial-chapter-index'],
    homeMarkers: ['se-chapter-index', 'data-psb-light="true"', 'data-button-kit="curtain-fill"'],
    detailMarker: 'det-loupe-inspect',
  },
  {
    id: 'soft-minimal-monograph',
    familyRoot: softMinimalRoot,
    styleFamilyId: 'soft-minimal',
    palette: 'paper',
    galleries: ['monograph', 'sequence'],
    homeBlockIds: ['sm-open-w3-01', 'sm-pure-08', 'sm-spa-01'],
    homeMarkers: [
      'sm-open-w3-01',
      'sm-pure-08',
      'sm-spa-01',
      'data-psb-light="true"',
      'data-button-kit="editorial-pill"',
    ],
    detailMarker: 'sm-detail-08',
  },
])(
  'Stage 4 recipe $id initializes atomically, passes zero-error check, and builds valid static output',
  async ({
    id,
    familyRoot,
    styleFamilyId,
    palette,
    galleries,
    homeBlockIds,
    homeMarkers,
    detailMarker,
  }) => {
    const blockedRoot = await freshDir(`recipe-blocked-${id}`);
    const { deps: emptyDeps } = makeDeps(blockedRoot, { productionStyleFamilyRoots: [] });
    expect(
      await main(
        ['init', '--root', blockedRoot, '--name', '阻塞对照', '--site-template', id, '--no-commit'],
        emptyDeps,
      ),
    ).not.toBe(0);
    expect(await readdir(blockedRoot)).toEqual([]);

    const root = await freshDir(`recipe-${id}`);
    const { deps, out, err } = makeDeps(root, { productionStyleFamilyRoots: [familyRoot] });
    expect(
      await main(
        ['init', '--root', root, '--name', '阶段四测试站', '--site-template', id, '--no-commit'],
        deps,
      ),
      out.join('') + err.join(''),
    ).toBe(0);

    const project = await readProjectDocument(root);
    expect(project.ok).toBe(true);
    if (!project.ok || project.value.kind !== 'v2') throw new Error('expected v2 project');
    expect(project.value.value.site.styleFamily?.id).toBe(styleFamilyId);
    expect(project.value.value.site.theme?.palette).toBe(palette);
    expect(project.value.value.navigation).toHaveLength(3);

    const pages = await readPageDocuments(root);
    expect(pages.map((page) => page.value.kind).sort()).toEqual([
      'about',
      'detail-preset',
      'gallery',
      'gallery',
      'home',
    ]);
    const homePage = pages.find((p) => p.value.kind === 'home');
    expect(
      homePage?.kind === 'v2' ? homePage.value.layout.blocks.map((b) => b.blockId) : [],
    ).toEqual(homeBlockIds);
    const detailPreset = pages.find((p) => p.value.kind === 'detail-preset');
    expect(detailPreset?.kind === 'v2' && detailPreset.value.layout.blocks[0]?.blockId).toBe(
      detailMarker,
    );

    expect(await main(['check', '--root', root], deps), out.join('') + err.join('')).toBe(0);
    const checkEnvelope = JSON.parse(out.at(-1) ?? '{}') as {
      value?: { counts?: { error?: number } };
    };
    expect(checkEnvelope.value?.counts?.error).toBe(0);

    expect(
      await main(['build', '--root', root, '--no-commit'], deps),
      out.join('') + err.join(''),
    ).toBe(0);

    const homeHtml = await readFile(join(root, 'dist', 'zh', 'index.html'), 'utf8');
    for (const marker of homeMarkers) {
      expect(homeHtml).toContain(marker);
    }
    for (const slug of galleries) {
      expect(homeHtml).toContain(`${slug}/index.html`);
      const galleryHtml = await readFile(join(root, 'dist', 'zh', slug, 'index.html'), 'utf8');
      expect(galleryHtml).toContain('<main');
    }
    const aboutHtml = await readFile(
      join(root, 'dist', 'zh', 'about-contact', 'index.html'),
      'utf8',
    );
    expect(aboutHtml).toContain('<main');

    const exportCheck = await checkExportedSite(
      { cwd: root, deps, json: true },
      { global: { root, waitSeconds: 0, noCommit: true, quiet: true } },
    );
    expect(exportCheck.value).toMatchObject({ status: 'ok', findings: [] });
  },
);

it('exposes complete 4-locale recipe metadata and assembles authentic zh-TW and ja skeletons', async () => {
  const cjkOrKana = /[\u3040-\u30ff\u4e00-\u9fff]/u;
  const kana = /[\u3040-\u30ff]/u;
  const leakedSimplifiedInTw = /[关于联画胶滚点细节览历计录设图页标隐开为与这]/u;

  expect(SITE_TEMPLATE_RECIPES).toHaveLength(5);
  for (const recipe of SITE_TEMPLATE_RECIPES) {
    for (const loc of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      expect(recipe.name[loc].trim().length, `${recipe.id}.name.${loc}`).toBeGreaterThan(0);
      expect(
        recipe.description[loc].trim().length,
        `${recipe.id}.description.${loc}`,
      ).toBeGreaterThan(0);
    }
    expect(recipe.name['zh-CN']).toMatch(cjkOrKana);
    expect(recipe.name['zh-TW']).toMatch(cjkOrKana);
    expect(recipe.name['zh-TW']).not.toMatch(leakedSimplifiedInTw);
    expect(recipe.description['zh-TW']).not.toMatch(leakedSimplifiedInTw);
    expect(recipe.name.ja).toMatch(cjkOrKana);
    expect(recipe.description.ja).toMatch(kana);
    expect(recipe.name.en).not.toMatch(cjkOrKana);
    expect(recipe.description.en).not.toMatch(cjkOrKana);
    expect(recipe.name.ja).not.toBe(recipe.name.en);
  }

  for (const targetLocale of ['zh-TW', 'ja'] as const) {
    const root = await freshDir(`portfolio-${targetLocale}`);
    const { deps, out, err } = makeDeps(root, { productionStyleFamilyRoots: [swissEditorialRoot] });
    const initExit = await main(
      [
        'init',
        '--root',
        root,
        '--name',
        targetLocale === 'zh-TW' ? '林氏影像誌' : '林写真館',
        '--site-template',
        'swiss-editorial-portfolio',
        '--source-locale',
        targetLocale,
        '--no-commit',
      ],
      deps,
    );
    expect(initExit, out.join('') + err.join('')).toBe(0);
    expect(await main(['check', '--root', root], deps), out.join('') + err.join('')).toBe(0);
    expect(
      await main(['build', '--root', root, '--no-commit'], deps),
      out.join('') + err.join(''),
    ).toBe(0);

    const pages = await readPageDocuments(root);
    const project = await readProjectDocument(root);
    expect(project.ok && project.value.kind === 'v2').toBe(true);
    if (!project.ok || project.value.kind !== 'v2') continue;
    const homePage = pages.find((p) => p.value.kind === 'home');
    if (homePage?.kind !== 'v2') throw new Error('missing v2 home page');

    for (const recipe of SITE_TEMPLATE_RECIPES) {
      let seq = 0;
      const skeleton = assembleSiteTemplateSkeleton(
        recipe.id,
        {
          ...project.value.value,
          navigation: [],
        },
        homePage.value,
        () => `${recipe.id}-${targetLocale}-${seq++}`,
      );
      expect(skeleton, `${recipe.id} (${targetLocale})`).not.toBeNull();
      const serialized = JSON.stringify({
        pages: skeleton?.pages ?? [],
        collections: skeleton?.collections ?? [],
      });
      if (targetLocale === 'zh-TW') {
        expect(serialized, `${recipe.id} zh-TW simplified leak`).not.toMatch(leakedSimplifiedInTw);
      } else {
        expect(serialized, `${recipe.id} ja missing Japanese kana`).toMatch(kana);
      }
    }

    if (targetLocale === 'zh-TW') {
      let multiSeq = 0;
      for (const recipe of SITE_TEMPLATE_RECIPES) {
        const multiSkeleton = assembleSiteTemplateSkeleton(
          recipe.id,
          {
            ...project.value.value,
            navigation: [],
            site: {
              ...project.value.value.site,
              sourceLocale: 'zh-CN',
              locales: ['zh-CN', 'zh-TW', 'en', 'ja'],
            },
          },
          homePage.value,
          () => `m-${recipe.id}-${multiSeq++}`,
        );
        expect(multiSkeleton).not.toBeNull();
        const navEntries = multiSkeleton?.project.navigation ?? [];
        expect(navEntries).toHaveLength(3);
        for (const nav of navEntries) {
          expect(Object.keys(nav.label).sort(), `${recipe.id} nav.label keys`).toEqual([
            'en',
            'ja',
            'zh-CN',
            'zh-TW',
          ]);
          for (const loc of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
            expect(nav.label[loc]?.trim().length, `${recipe.id} nav.label.${loc}`).toBeGreaterThan(
              0,
            );
          }
          expect(nav.label['zh-TW']).not.toMatch(leakedSimplifiedInTw);
          expect(nav.label.ja).toMatch(cjkOrKana);
          expect(nav.label.ja).not.toBe(nav.label.en);
          expect(nav.label.en).not.toMatch(cjkOrKana);
        }
        const textBindings = (multiSkeleton?.pages ?? [])
          .flatMap((page) => page.layout.blocks)
          .flatMap((block) => Object.values(block.bindings))
          .filter(
            (binding): binding is { type: 'text'; value: Record<string, string> } =>
              binding.type === 'text' && Object.values(binding.value).some((v) => v.length > 0),
          );
        expect(textBindings.length).toBeGreaterThan(0);
        for (const binding of textBindings) {
          const vals = Object.values(binding.value);
          if (vals.every((v) => v === vals[0])) continue; // 站点名 / 作者名等专有名词保持原样
          expect(Object.keys(binding.value).sort()).toEqual(['en', 'ja', 'zh-CN', 'zh-TW']);
          expect(binding.value['zh-TW']).not.toMatch(leakedSimplifiedInTw);
          expect(binding.value.ja).toMatch(cjkOrKana);
          expect(binding.value.ja).not.toBe(binding.value.en);
        }
        expect(JSON.stringify(textBindings)).toMatch(kana);
      }
    }
  }
  expect(typeof assembleSiteTemplate).toBe('function');
});
