/**
 * 拉取随包 Git（MinGit）：下载 → 字节数与 SHA-256 校验 → 解压到 `build/git`。
 *
 * 事实来源只有 `vendor/mingit.json`（版本、URL、字节数、SHA-256、许可文件名）。
 * 任何一项对不上都失败退出，不把未校验的内容放进打包目录。
 *
 * 幂等：`build/git/.psb-mingit.json` 记录同一份清单时直接跳过；清单变化或产物
 * 缺失则重建整个 `build/git`。产物目录是构建缓存，不入库（见 .gitignore）。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const MANIFEST_FILE = join(APP_DIR, 'vendor', 'mingit.json');
const NOTICES_FILE = join(APP_DIR, 'vendor', 'THIRD-PARTY-NOTICES.txt');
const TARGET_DIR = join(APP_DIR, 'build', 'git');
const STAMP_FILE = join(TARGET_DIR, '.psb-mingit.json');
const DOWNLOAD_DIR = join(APP_DIR, 'build');
const STAMP_SCHEMA = 1;

/** 读清单并做形状检查：缺字段直接失败，避免用半份事实去下载。 */
function readManifest() {
  const manifest = JSON.parse(readFileSync(MANIFEST_FILE, 'utf8'));
  const fields = ['version', 'asset', 'url', 'bytes', 'sha256', 'licenseFile'];
  for (const field of fields) {
    if (manifest[field] === undefined || manifest[field] === null) {
      throw new Error(`vendor/mingit.json 缺字段：${field}`);
    }
  }
  if (!/^[0-9a-f]{64}$/.test(manifest.sha256)) {
    throw new Error('vendor/mingit.json 的 sha256 不是 64 位小写十六进制');
  }
  if (!Number.isInteger(manifest.bytes) || manifest.bytes <= 0) {
    throw new Error('vendor/mingit.json 的 bytes 必须是正整数');
  }
  return manifest;
}

/** 现有产物是否就是清单描述的那一份。 */
function isUpToDate(manifest) {
  if (!existsSync(join(TARGET_DIR, 'cmd', 'git.exe'))) {
    return false;
  }
  if (!existsSync(join(TARGET_DIR, manifest.licenseFile))) {
    return false;
  }
  try {
    const stamp = JSON.parse(readFileSync(STAMP_FILE, 'utf8'));
    return (
      stamp.schemaVersion === STAMP_SCHEMA &&
      stamp.version === manifest.version &&
      stamp.sha256 === manifest.sha256
    );
  } catch {
    return false;
  }
}

async function sha256File(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

const DOWNLOAD_TIMEOUT_MS =
  Number.parseInt(process.env['PSB_GIT_DOWNLOAD_TIMEOUT_MS'] ?? '', 10) || 180_000;

/** 下载到 `build/` 下的临时文件；网络失败或超时清理残缺文件后原样抛出。 */
async function download(manifest, target) {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const response = await fetch(manifest.url, { redirect: 'follow', signal });
  if (!response.ok || response.body === null) {
    throw new Error(`下载失败：HTTP ${response.status} ${manifest.url}`);
  }
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(target), { signal });
  } catch (error) {
    await rm(target, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 解压：用 Windows 自带的 bsdtar（10.0.17063 起随系统提供）解 zip。
 *
 * 不用 PowerShell 的 `Expand-Archive`：本机 PowerShell 7 与系统模块混用时它会抛
 * 「找不到 ExtractToDirectory 重载」却仍以 0 退出，正好是最危险的「静默空解压」。
 * tar 对 zip 的支持稳定，且解压后仍由下面的必需文件检查兜底。
 */
function expandArchive(zipFile) {
  const result = spawnSync('tar.exe', ['-xf', zipFile, '-C', TARGET_DIR], {
    encoding: 'utf8',
    timeout: 300_000,
    windowsHide: true,
  });
  if (result.error !== undefined) {
    throw new Error(`启动 tar.exe 解压失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`解压失败（退出 ${String(result.status)}）：${result.stderr.trim()}`);
  }
}

async function main() {
  if (process.platform !== 'win32') {
    console.log(
      `[fetch-git] 非 Windows 平台（${process.platform}）直接复用系统 git，跳过 MinGit 下载。`,
    );
    return;
  }

  const manifest = readManifest();

  if (isUpToDate(manifest)) {
    console.log(`[fetch-git] 已就绪：MinGit ${manifest.version}（${TARGET_DIR}）`);
    return;
  }

  await mkdir(DOWNLOAD_DIR, { recursive: true });
  await rm(TARGET_DIR, { recursive: true, force: true });

  // 离线复验：`PSB_MINGIT_ZIP` 指向已下载好的官方 zip（离线机器 / 复跑用），
  // 同样要过字节数与 SHA-256；不复制、不修改这份来源文件。
  const offlineZip = process.env.PSB_MINGIT_ZIP?.trim();
  let zipFile;
  if (offlineZip !== undefined && offlineZip.length > 0) {
    if (!existsSync(offlineZip)) {
      throw new Error(`PSB_MINGIT_ZIP 不存在：${offlineZip}`);
    }
    zipFile = offlineZip;
    console.log(`[fetch-git] 使用本地 zip：${offlineZip}`);
  } else {
    zipFile = join(DOWNLOAD_DIR, `${manifest.asset}.download`);
    console.log(`[fetch-git] 下载 ${manifest.asset}（${String(manifest.bytes)} 字节）`);
    await download(manifest, zipFile);
  }

  const bytes = statSync(zipFile).size;
  if (bytes !== manifest.bytes) {
    if (offlineZip === undefined || offlineZip.length === 0) {
      await rm(zipFile, { force: true });
    }
    throw new Error(`字节数不符：期望 ${String(manifest.bytes)}，实得 ${String(bytes)}`);
  }
  const sha256 = await sha256File(zipFile);
  if (sha256 !== manifest.sha256) {
    if (offlineZip === undefined || offlineZip.length === 0) {
      await rm(zipFile, { force: true });
    }
    throw new Error(`SHA-256 不符：期望 ${manifest.sha256}，实得 ${sha256}`);
  }

  await mkdir(TARGET_DIR, { recursive: true });
  expandArchive(zipFile);

  // 许可文本必须在包里：找不到就说明资产布局变了，宁可失败也不发缺许可的包。
  const license = join(TARGET_DIR, manifest.licenseFile);
  if (!existsSync(license)) {
    throw new Error(`MinGit 包内缺少许可文件：${manifest.licenseFile}`);
  }
  if (!existsSync(join(TARGET_DIR, 'cmd', 'git.exe'))) {
    throw new Error('MinGit 包内缺少 cmd/git.exe');
  }
  writeFileSync(join(TARGET_DIR, 'THIRD-PARTY-NOTICES.txt'), await readFile(NOTICES_FILE));
  writeFileSync(
    STAMP_FILE,
    `${JSON.stringify(
      {
        schemaVersion: STAMP_SCHEMA,
        version: manifest.version,
        asset: manifest.asset,
        bytes: manifest.bytes,
        sha256: manifest.sha256,
      },
      null,
      2,
    )}\n`,
  );

  rmSync(join(DOWNLOAD_DIR, `${manifest.asset}.download`), { force: true });
  console.log(
    `[fetch-git] 完成：MinGit ${manifest.version} → ${resolve(TARGET_DIR)}（SHA-256 校验通过）`,
  );
}

main().catch((error) => {
  console.error(`[fetch-git] 失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
