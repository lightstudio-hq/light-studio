import { describe, expect, it } from 'vitest';
import {
  AssetSchema,
  CollectionSchema,
  PageSchema,
  PageV2Schema,
  SeriesWorkSchema,
  SingleWorkSchema,
  WorkSchema,
} from '../../../packages/core-schema/src/index.js';
import {
  assetFixture,
  collectionFixture,
  pageFixture,
  seriesWorkFixture,
  singleWorkFixture,
} from './fixtures.js';

const ASSET_ID_A = seriesWorkFixture.members[0]!;
const ULID_PAGE_V2 = '01ARZ3NDEKTSV4RRFFQ69G5FBV';

describe('ADR-0117 backward-compatible multi-locale titles & sceneNotes', () => {
  it('legacy entities without localized maps parse cleanly', () => {
    expect(AssetSchema.safeParse(assetFixture).success).toBe(true);
    expect(WorkSchema.safeParse(singleWorkFixture).success).toBe(true);
    expect(WorkSchema.safeParse(seriesWorkFixture).success).toBe(true);
    expect(CollectionSchema.safeParse(collectionFixture).success).toBe(true);
    expect(PageSchema.safeParse(pageFixture).success).toBe(true);

    const v2Page = {
      id: ULID_PAGE_V2,
      kind: 'custom',
      parentId: null,
      title: '关于',
      intro: { 'zh-CN': '简介' },
      inNavigation: false,
      order: 1,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'neutral', footer: 'neutral' },
      },
    };
    expect(PageV2Schema.safeParse(v2Page).success).toBe(true);
  });

  it('preserves optional titleLocalized, nameLocalized, and sceneNotesLocalized', () => {
    const asset = AssetSchema.parse({
      ...assetFixture,
      titleLocalized: { 'zh-CN': '海边晨雾', en: 'Morning Mist' },
    });
    expect(asset.titleLocalized).toEqual({ 'zh-CN': '海边晨雾', en: 'Morning Mist' });

    const single = SingleWorkSchema.parse({
      ...singleWorkFixture,
      titleLocalized: { en: 'Dawn', ja: '夜明け' },
    });
    expect(single.titleLocalized).toEqual({ en: 'Dawn', ja: '夜明け' });

    const series = SeriesWorkSchema.parse({
      ...seriesWorkFixture,
      titleLocalized: { en: 'Coastline' },
      sceneNotesLocalized: {
        [ASSET_ID_A]: { 'zh-CN': '涨潮前', en: 'Before high tide' },
      },
    });
    expect(series.titleLocalized).toEqual({ en: 'Coastline' });
    expect(series.sceneNotesLocalized?.[ASSET_ID_A]).toEqual({
      'zh-CN': '涨潮前',
      en: 'Before high tide',
    });

    const collection = CollectionSchema.parse({
      ...collectionFixture,
      nameLocalized: { en: 'Selected Works', 'zh-TW': '精選作品' },
    });
    expect(collection.nameLocalized).toEqual({ en: 'Selected Works', 'zh-TW': '精選作品' });

    const page = PageSchema.parse({
      ...pageFixture,
      titleLocalized: { en: 'About', ja: '概要' },
    });
    expect(page.titleLocalized).toEqual({ en: 'About', ja: '概要' });

    const pageV2 = PageV2Schema.parse({
      id: ULID_PAGE_V2,
      kind: 'gallery',
      parentId: null,
      title: '画廊',
      titleLocalized: { en: 'Gallery' },
      intro: {},
      inNavigation: true,
      order: 0,
      withdrawn: false,
      layout: {
        mode: 'blocks',
        blocks: [],
        chrome: { navigation: 'auto', footer: 'auto' },
      },
    });
    expect(pageV2.titleLocalized).toEqual({ en: 'Gallery' });
  });

  it('enforces locale tags, asset length cap, and ULID keys on localized maps', () => {
    expect(
      AssetSchema.safeParse({
        ...assetFixture,
        titleLocalized: { 'zh-cn': 'bad locale case' },
      }).success,
    ).toBe(false);

    expect(
      AssetSchema.safeParse({
        ...assetFixture,
        titleLocalized: { en: 'a'.repeat(201) },
      }).success,
    ).toBe(false);

    expect(
      SeriesWorkSchema.safeParse({
        ...seriesWorkFixture,
        sceneNotesLocalized: { 'not-a-ulid': { en: 'Invalid key' } },
      }).success,
    ).toBe(false);

    expect(
      CollectionSchema.safeParse({
        ...collectionFixture,
        nameLocalized: { INVALID: 'nope' },
      }).success,
    ).toBe(false);
  });
});
