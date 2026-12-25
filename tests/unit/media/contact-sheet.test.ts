import { createHash } from 'node:crypto';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_CONTACT_SHEET_MAX_FRAMES,
  MediaError,
  RECOMMENDED_CONTACT_SHEET_FRAMES,
  generateContactSheet,
  normalizePreviewWebp,
  pickPublicWebpVariant,
  type ContactSheetEntry,
} from '../../../packages/media/src/index.js';
import { makeScratchDir, removeScratchDir, sharp } from './helpers/scratch.js';

const tempDirs: string[] = [];

async function makeTempDir(label: string): Promise<string> {
  const dir = await makeScratchDir(label);
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await removeScratchDir(dir);
  }
});

function shaHex(seed: string): string {
  return createHash('sha256').update(seed).digest('hex');
}

async function writeSolidWebp(
  absPath: string,
  width: number,
  height: number,
  rgb: { readonly r: number; readonly g: number; readonly b: number },
): Promise<void> {
  await mkdir(join(absPath, '..'), { recursive: true });
  const buf = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: rgb,
    },
  })
    .webp({ quality: 85 })
    .toBuffer();
  await writeFile(absPath, buf);
}

async function listAllFilesRelative(rootDir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...(await listAllFilesRelative(join(rootDir, entry.name), rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

describe('contact-sheet 纯内存合成与原片隔离', () => {
  it('默认常量符合 12–16 格规格', () => {
    expect(RECOMMENDED_CONTACT_SHEET_FRAMES).toBe(12);
    expect(DEFAULT_CONTACT_SHEET_MAX_FRAMES).toBe(16);
  });

  it('在内存中渲染 12–16 格 #01–#16 角标 WebP 联系表并计算 lumaAvg/toneTag/aspect，且零临时文件写盘', async () => {
    const root = await makeTempDir('contact-sheet-16');
    const publicDir = join(root, 'assets', 'public');
    const originalsDir = join(root, 'assets', 'originals');
    await mkdir(originalsDir, { recursive: true });

    const specs = [
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9CS001',
        w: 480,
        h: 320,
        rgb: { r: 20, g: 20, b: 20 },
        tone: 'low-key',
        aspect: 'landscape',
      },
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9CS002',
        w: 320,
        h: 480,
        rgb: { r: 128, g: 128, b: 128 },
        tone: 'mid-tone',
        aspect: 'portrait',
      },
      {
        id: '01JD8Q2W3X4Y5Z6A7B8C9CS003',
        w: 400,
        h: 400,
        rgb: { r: 235, g: 235, b: 235 },
        tone: 'high-key',
        aspect: 'square',
      },
    ] as const;

    const entries: ContactSheetEntry[] = [];
    for (let i = 0; i < 18; i += 1) {
      const spec = specs[i % specs.length]!;
      const assetId = `01JD8Q2W3X4Y5Z6A7B8C9CS${String(i + 1).padStart(3, '0')}`;
      const sha = shaHex(assetId);
      const webpFile = join(publicDir, sha, '480.webp');
      await writeSolidWebp(webpFile, spec.w, spec.h, spec.rgb);
      // 放入不可解码的假原片文件：证明联系表绝不碰 assets/originals/
      await writeFile(join(originalsDir, `${sha}.jpg`), 'DO-NOT-READ-ORIGINAL', 'utf8');
      entries.push({ assetId, sha256: sha });
    }

    const beforeTree = await listAllFilesRelative(root);

    const sheet12 = await generateContactSheet({
      projectRoot: root,
      entries: entries.slice(0, 12),
    });
    expect(sheet12.cells).toHaveLength(12);
    expect(sheet12.cells[0]?.badge).toBe('#01');
    expect(sheet12.cells[11]?.badge).toBe('#12');

    // 传入 18 条时自动夹紧至 16 格
    const sheet16 = await generateContactSheet({
      projectRoot: root,
      entries,
    });

    const afterTree = await listAllFilesRelative(root);
    expect(afterTree).toEqual(beforeTree);

    expect(sheet16.cells).toHaveLength(16);
    expect(sheet16.cells[0]).toMatchObject({
      index: 1,
      badge: '#01',
      assetId: entries[0]!.assetId,
      toneTag: 'low-key',
      aspect: 'landscape',
    });
    expect(sheet16.cells[1]).toMatchObject({
      index: 2,
      badge: '#02',
      assetId: entries[1]!.assetId,
      toneTag: 'mid-tone',
      aspect: 'portrait',
    });
    expect(sheet16.cells[2]).toMatchObject({
      index: 3,
      badge: '#03',
      assetId: entries[2]!.assetId,
      toneTag: 'high-key',
      aspect: 'square',
    });
    expect(sheet16.cells[15]?.badge).toBe('#16');
    for (const cell of sheet16.cells) {
      expect(cell.lumaAvg).toBeGreaterThanOrEqual(0);
      expect(cell.lumaAvg).toBeLessThanOrEqual(1);
    }

    const decoded = await sharp(Buffer.from(sheet16.webpBase64, 'base64')).metadata();
    expect(decoded.format).toBe('webp');
    expect(decoded.width).toBe(sheet16.width);
    expect(decoded.height).toBe(sheet16.height);
    expect(sheet16.width).toBeGreaterThan(0);
    expect(sheet16.height).toBeGreaterThan(0);

    // NaN / Infinity 数值参数自动钳位，不崩或产出非法尺寸（AUD-180）
    const clampedSheet = await generateContactSheet({
      projectRoot: root,
      entries: entries.slice(0, 2),
      maxFrames: Number.NaN,
      columns: Number.POSITIVE_INFINITY,
      cellWidth: Number.NaN,
      cellHeight: Number.NaN,
      gap: Number.NaN,
      quality: Number.NaN,
    });
    expect(clampedSheet.cells).toHaveLength(2);
    expect(clampedSheet.width).toBeGreaterThan(0);
    expect(clampedSheet.height).toBeGreaterThan(0);
  });

  it('明确拒绝 assets/originals/ 路径、越界路径、非 webp 路径与空列表', async () => {
    const root = await makeTempDir('contact-sheet-guards');
    const publicDir = join(root, 'assets', 'public');
    const originalsDir = join(root, 'assets', 'originals');
    const sha = shaHex('guard-asset');
    await writeSolidWebp(join(publicDir, sha, '480.webp'), 320, 240, { r: 100, g: 100, b: 100 });
    await writeSolidWebp(join(originalsDir, `${sha}.webp`), 320, 240, { r: 100, g: 100, b: 100 });
    await writeSolidWebp(join(root, 'outside.webp'), 320, 240, { r: 100, g: 100, b: 100 });

    await expect(
      generateContactSheet({
        publicDir,
        entries: [{ assetId: 'a1', webpPath: join(originalsDir, `${sha}.webp`) }],
      }),
    ).rejects.toBeInstanceOf(MediaError);

    await expect(
      generateContactSheet({
        publicDir: originalsDir,
        entries: [{ assetId: 'a1', sha256: sha }],
      }),
    ).rejects.toBeInstanceOf(MediaError);

    await expect(pickPublicWebpVariant(originalsDir, sha)).rejects.toBeInstanceOf(MediaError);

    await expect(
      generateContactSheet({
        publicDir,
        entries: [{ assetId: 'a1', webpPath: join(root, 'outside.webp') }],
      }),
    ).rejects.toBeInstanceOf(MediaError);

    await expect(
      generateContactSheet({
        publicDir,
        entries: [{ assetId: 'a1', webpPath: join(publicDir, sha, '480.jpg') }],
      }),
    ).rejects.toBeInstanceOf(MediaError);

    await expect(
      generateContactSheet({
        publicDir,
        entries: [],
      }),
    ).rejects.toBeInstanceOf(MediaError);

    // 若系统允许创建符号链接，验证 realpath 逃逸到 assets/originals/ 同样被拒
    const symlinkPath = join(publicDir, sha, 'link-escape.webp');
    let symlinkCreated: boolean;
    try {
      await symlink(join(originalsDir, `${sha}.webp`), symlinkPath);
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      await expect(
        generateContactSheet({
          publicDir,
          entries: [{ assetId: 'a1', webpPath: symlinkPath }],
        }),
      ).rejects.toBeInstanceOf(MediaError);
    }
  });

  it('pickPublicWebpVariant 选择最接近目标宽度的派生 WebP，normalizePreviewWebp 输出 <= 640px WebP', async () => {
    const root = await makeTempDir('contact-sheet-normalize');
    const publicDir = join(root, 'assets', 'public');
    const sha = shaHex('pick-variant');
    await writeSolidWebp(join(publicDir, sha, '320.webp'), 320, 200, { r: 80, g: 90, b: 100 });
    await writeSolidWebp(join(publicDir, sha, '960.webp'), 960, 600, { r: 80, g: 90, b: 100 });

    const picked480 = await pickPublicWebpVariant(publicDir, sha, 480);
    expect(picked480).toBe(join(publicDir, sha, '960.webp'));

    const picked200 = await pickPublicWebpVariant(publicDir, sha, 200);
    expect(picked200).toBe(join(publicDir, sha, '320.webp'));

    const largePng = await sharp({
      create: { width: 1280, height: 800, channels: 3, background: { r: 40, g: 60, b: 90 } },
    })
      .png()
      .toBuffer();

    const normalized = await normalizePreviewWebp(largePng, 640);
    const meta = await sharp(normalized).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(400);

    const smallWebp = await sharp({
      create: { width: 320, height: 200, channels: 3, background: { r: 40, g: 60, b: 90 } },
    })
      .webp()
      .toBuffer();
    const preserved = await normalizePreviewWebp(smallWebp, 640);
    const preservedMeta = await sharp(preserved).metadata();
    expect(preservedMeta.format).toBe('webp');
    expect(preservedMeta.width).toBe(320);
  });
});
