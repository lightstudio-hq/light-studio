/**
 * 无密钥「上线档案单」（`.studio/deployments.json`）单元测试。
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MAX_DEPLOY_HISTORY,
  createEmptyDeployLedger,
  readDeployLedger,
  recordDeployLedgerEntry,
} from '../../../packages/skill-cli/src/index.js';
import { freshDir, removeDir } from './helpers.js';

const createdDirs: string[] = [];

afterEach(async () => {
  for (const dir of createdDirs.splice(0)) {
    await removeDir(dir);
  }
});

async function makeTempRoot(name: string): Promise<string> {
  const dir = await freshDir(name);
  createdDirs.push(dir);
  return dir;
}

describe('deploy-ledger 无密钥上线档案单', () => {
  it('档案不存在时返回空结构且不创建文件', async () => {
    const root = await makeTempRoot('ledger-empty');
    const res = await readDeployLedger(root);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.exists).toBe(false);
    expect(res.ledger).toEqual(createEmptyDeployLedger());
  });

  it('按最新在前追加记录并最多保留 10 条历史，且规范化 basePath', async () => {
    const root = await makeTempRoot('ledger-cap');

    for (let i = 1; i <= MAX_DEPLOY_HISTORY + 2; i += 1) {
      const res = await recordDeployLedgerEntry(
        root,
        {
          platform: 'cloudflare-pages',
          url: `https://site-${i}.pages.dev/`,
          basePath: i === 1 ? 'portfolio-demo/' : '/',
          projectOrBucket: 'demo-pages',
          editionTag: `v1.${i}`,
          verifyStatus: 'passed',
          filesCount: 100 + i,
        },
        {
          now: () => new Date(Date.UTC(2026, 11, 16, 12, i, 0)),
          newId: () => `01M9TEST0000000000000000${String(i).padStart(2, '0')}`,
        },
      );
      expect(res.ok).toBe(true);
    }

    const readBack = await readDeployLedger(root);
    expect(readBack.ok).toBe(true);
    if (!readBack.ok) return;
    expect(readBack.exists).toBe(true);
    expect(readBack.ledger.history).toHaveLength(MAX_DEPLOY_HISTORY);
    expect(readBack.ledger.latest?.editionTag).toBe('v1.12');
    expect(readBack.ledger.latest?.basePath).toBe('');
    expect(readBack.ledger.history[MAX_DEPLOY_HISTORY - 1]?.editionTag).toBe('v1.3');
  });

  it('拒绝写入疑似密钥、令牌、带账号密码的 URL 或非法自定义域名', async () => {
    const root = await makeTempRoot('ledger-secret');

    const withAuthUrl = await recordDeployLedgerEntry(root, {
      platform: 'alibaba-oss',
      url: 'https://user:secret@photos.example.com/',
      projectOrBucket: 'example-bucket',
    });
    expect(withAuthUrl.ok).toBe(false);

    const withGithubToken = await recordDeployLedgerEntry(root, {
      platform: 'github-pages',
      url: 'https://user.github.io/site/',
      projectOrBucket: 'user/site',
      note: 'ghp_1234567890abcdef123456',
    });
    expect(withGithubToken.ok).toBe(false);

    const withAliyunKey = await recordDeployLedgerEntry(root, {
      platform: 'alibaba-oss',
      url: 'https://photos.example.com/',
      projectOrBucket: 'LTAI5tSecretExampleKey123',
    });
    expect(withAliyunKey.ok).toBe(false);

    const withBadDomain = await recordDeployLedgerEntry(root, {
      platform: 'alibaba-oss',
      url: 'https://photos.example.com/',
      customDomain: 'https://photos.example.com',
      projectOrBucket: 'example-bucket',
    });
    expect(withBadDomain.ok).toBe(false);
  });

  it('档案 JSON 损坏时明确报错', async () => {
    const root = await makeTempRoot('ledger-corrupt');
    await mkdir(join(root, '.studio'), { recursive: true });
    await writeFile(join(root, '.studio', 'deployments.json'), '{broken json', 'utf8');

    const res = await readDeployLedger(root);
    expect(res.ok).toBe(false);
  });
});
