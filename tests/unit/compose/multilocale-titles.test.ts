import { describe, expect, it } from 'vitest';
import type { ResolvedBlockWork } from '../../../packages/core-schema/src/index.js';
import {
  composeSite,
  createBlockPageView,
  resolvePageBlocks,
} from '../../../packages/compose/src/index.js';
import { resolveEntityTitle } from '../../../packages/compose/src/block-inputs.js';
import { hash, instance, page as blockPage, resource, snapshot } from './block-helpers.js';
import {
  IDS,
  makeAsset,
  makeComposeInput,
  makePage,
  makeSeriesWork,
  makeSingleWork,
} from './helpers.js';

describe('compose multi-locale titles & sceneNotes (ADR-0117)', () => {
  it('resolveEntityTitle matches BCP-47 fallback and falls back to primary without leaking other locales', () => {
    expect(resolveEntityTitle('主标题', undefined, 'en', 'zh-CN')).toBe('主标题');
    expect(resolveEntityTitle('主标题', { en: 'English Title' }, 'en-US', 'zh-CN')).toBe(
      'English Title',
    );
    expect(resolveEntityTitle('主标题', { 'zh-CN': '源标题', en: 'English' }, 'ja', 'zh-CN')).toBe(
      '源标题',
    );
    expect(resolveEntityTitle('主标题', { en: '   ' }, 'en', 'zh-CN')).toBe('主标题');
    expect(resolveEntityTitle('主标题', { en: 'English' }, 'ja', 'zh-CN')).toBe('主标题');
  });

  it('projects localized PageV2 title, nav fallback, Work title, Asset alt, sceneNotes, and entity-field(title)', () => {
    const base = snapshot();
    const localizedSnapshot = {
      ...base,
      project: {
        ...base.project,
        navigation: [{ pageId: 'P1', label: {}, order: 0 }],
      },
      pages: [
        blockPage(
          [
            instance({ type: 'works', workIds: ['W2'], expand: 'members' }, { instanceId: 'I1' }),
            instance(
              { type: 'entity-field', entity: 'asset', id: 'A2', field: 'title' },
              { instanceId: 'I2' },
            ),
          ],
          'P1',
        ),
      ].map((entry) => ({
        ...entry,
        title: '默认页名',
        titleLocalized: { en: 'Gallery Page' },
      })),
      assets: base.assets.map((asset) =>
        asset.id === 'A2'
          ? { ...asset, title: '原片默认名', titleLocalized: { en: 'Localized Frame A2' } }
          : asset,
      ),
      works: base.works.map((work) =>
        work.id === 'W2' && work.kind === 'series'
          ? {
              ...work,
              title: '默认组照',
              titleLocalized: { en: 'Coastal Series' },
              sceneNotes: { A2: '涨潮前', A3: '退潮后' },
              sceneNotesLocalized: {
                A2: { en: 'Before high tide' },
                A3: { en: '   ' },
              },
            }
          : work,
      ),
      resources: [
        resource({
          inputs: [
            {
              name: 'content',
              type: 'works',
              required: true,
              role: 'content',
              localizable: false,
              expand: 'members',
            },
          ],
        }),
        resource({
          blockId: 'wall',
          variantId: 'title-var',
        }),
      ],
    };
    const snapWithInput = {
      ...localizedSnapshot,
      pages: [
        {
          ...localizedSnapshot.pages[0]!,
          layout: {
            ...localizedSnapshot.pages[0]!.layout,
            blocks: [
              instance({ type: 'works', workIds: ['W2'], expand: 'members' }, { instanceId: 'I1' }),
              instance(
                { type: 'entity-field', entity: 'asset', id: 'A2', field: 'title' },
                { instanceId: 'I2', variantId: 'title-var' },
              ),
            ],
          },
        },
      ],
      resources: [
        resource({
          inputs: [
            {
              name: 'content',
              type: 'works',
              required: true,
              role: 'content',
              localizable: false,
              expand: 'members',
            },
          ],
        }),
        resource({
          variantId: 'title-var',
          inputs: [
            {
              name: 'content',
              type: 'text',
              required: true,
              role: 'content',
              localizable: true,
              fields: ['title'],
            },
          ],
        }),
      ],
    };

    const resolvedEn = resolvePageBlocks(snapWithInput.pages[0]!, snapWithInput, {
      locale: 'en',
      purpose: 'review',
      sha256Hex: hash,
    });
    const viewEn = createBlockPageView(snapWithInput, resolvedEn);
    expect(viewEn.title).toBe('Gallery Page');
    expect(viewEn.navigation[0]?.label).toBe('Gallery Page');

    const worksEn = resolvedEn.blocks[0]?.inputs['content']?.value as ResolvedBlockWork[];
    expect(worksEn[0]?.title).toBe('Coastal Series');
    expect(worksEn[0]?.images.find((img) => img.assetId === 'A2')?.alt).toBe('Localized Frame A2');
    expect(worksEn[0]?.sceneNotes).toEqual({
      A2: 'Before high tide',
      A3: '退潮后',
    });
    expect(resolvedEn.blocks[1]?.inputs['content']?.value).toBe('Localized Frame A2');

    // Primary locale stays primary when sourceLocale key is absent
    const resolvedZh = resolvePageBlocks(snapWithInput.pages[0]!, snapWithInput, {
      locale: 'zh',
      purpose: 'review',
      sha256Hex: hash,
    });
    const viewZh = createBlockPageView(snapWithInput, resolvedZh);
    expect(viewZh.title).toBe('默认页名');
    expect(viewZh.navigation[0]?.label).toBe('默认页名');
    const worksZh = resolvedZh.blocks[0]?.inputs['content']?.value as ResolvedBlockWork[];
    expect(worksZh[0]?.title).toBe('默认组照');
    expect(worksZh[0]?.sceneNotes).toEqual({ A2: '涨潮前', A3: '退潮后' });

    // Digest updates when localized map changes
    const mutatedSnap = {
      ...snapWithInput,
      works: snapWithInput.works.map((work) =>
        work.id === 'W2' && work.kind === 'series'
          ? { ...work, titleLocalized: { en: 'Updated Coastal Series' } }
          : work,
      ),
    };
    const resolvedMutated = resolvePageBlocks(mutatedSnap.pages[0]!, mutatedSnap, {
      locale: 'en',
      purpose: 'review',
      sha256Hex: hash,
    });
    expect(resolvedMutated.blocks[0]?.inputs['content']?.acknowledgementDigest).not.toBe(
      resolvedEn.blocks[0]?.inputs['content']?.acknowledgementDigest,
    );
  });

  it('legacy composeSite resolves localized titles, alt, and sceneNotes in secondary locale', async () => {
    const assetA = {
      ...makeAsset(IDS.assetA, '海边'),
      titleLocalized: { en: 'Seaside' },
    };
    const workSeries = {
      ...makeSeriesWork(IDS.workSeries, [IDS.assetA, IDS.assetB], IDS.assetA, '山海'),
      titleLocalized: { en: 'Mountains & Sea' },
      sceneNotes: { [IDS.assetA]: '清晨' },
      sceneNotesLocalized: { [IDS.assetA]: { en: 'Early morning' } },
    };
    const workSingle = {
      ...makeSingleWork(IDS.workSingle, IDS.assetA, '单图'),
      titleLocalized: { en: 'Single Shot' },
    };
    const pageGallery = {
      ...makePage(IDS.pageGallery, 'gallery', '展列', [
        { type: 'gallery', title: '展列', source: { mode: 'fixed', workIds: [IDS.workSeries] } },
      ]),
      titleLocalized: { en: 'Exhibition' },
    };

    const result = await composeSite(
      makeComposeInput({
        locale: 'en',
        assets: [assetA, makeAsset(IDS.assetB, '山')],
        works: [workSingle, workSeries],
        pages: [makePage(IDS.pageHome, 'home', '首页'), pageGallery],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const gallery = result.value.pages.find((p) => p.id === IDS.pageGallery);
    expect(gallery?.title).toBe('Exhibition');
    const composedWork = gallery?.moduleData[0]?.works[0];
    expect(composedWork?.work.title).toBe('Mountains & Sea');
    expect(composedWork?.cover?.alt).toBe('Seaside');
    if (composedWork?.work.kind === 'series') {
      expect(composedWork.work.sceneNotes[IDS.assetA]).toBe('Early morning');
    }
  });

  it('prefers target-locale Page.titleLocalized over source-locale nav label fallback', () => {
    const base = snapshot();
    const snap = {
      ...base,
      project: {
        ...base.project,
        site: {
          ...base.project.site,
          sourceLocale: 'zh-CN',
          locales: ['zh-CN', 'en'],
        },
        navigation: [{ pageId: base.pages[0]!.id, label: { 'zh-CN': '作品' }, order: 1 }],
        addresses: {
          'zh-CN': { [base.pages[0]!.id]: 'works' },
          en: { [base.pages[0]!.id]: 'works' },
        },
      },
      pages: [
        {
          ...base.pages[0]!,
          title: '作品',
          titleLocalized: { 'zh-CN': '作品', en: 'Works' },
        },
      ],
    };
    const resolvedEn = resolvePageBlocks(snap.pages[0]!, snap, {
      locale: 'en',
      purpose: 'review',
      sha256Hex: hash,
    });
    expect(createBlockPageView(snap, resolvedEn).navigation[0]?.label).toBe('Works');

    const resolvedZh = resolvePageBlocks(snap.pages[0]!, snap, {
      locale: 'zh-CN',
      purpose: 'review',
      sha256Hex: hash,
    });
    expect(createBlockPageView(snap, resolvedZh).navigation[0]?.label).toBe('作品');
  });
});
