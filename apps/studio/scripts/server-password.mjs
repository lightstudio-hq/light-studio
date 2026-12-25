#!/usr/bin/env node
/**
 * 个人自托管单站长口令管理工具（ADR-0097 / D-292）。
 *
 * 用法（零第三方依赖，仅用 Node 内置 `node:crypto`）：
 *   node apps/studio/scripts/server-password.mjs init-password --project <dir> [--password <pw>] [--json]
 *   node apps/studio/scripts/server-password.mjs reset-password --project <dir> [--password <pw>] [--json]
 *   node apps/studio/scripts/server-password.mjs hash-password [--password <pw>] [--json]
 */
import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import readline from 'node:readline/promises';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const SALT_BYTES = 16;
const SECRET_BYTES = 32;
const MAX_PASSWORD_LENGTH = 1024;

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function printHelp() {
  process.stderr.write(
    [
      '用法：',
      '  node apps/studio/scripts/server-password.mjs init-password --project <dir> [--password <pw>] [--json]',
      '  node apps/studio/scripts/server-password.mjs reset-password --project <dir> [--password <pw>] [--json]',
      '  node apps/studio/scripts/server-password.mjs hash-password [--password <pw>] [--json]',
      '',
      '说明：',
      '  - 可通过 --password、环境变量 PSB_PASSWORD 或标准输入提供密码。',
      '  - reset-password 会重新生成密码哈希并轮换 sessionSecretHex，同时清空 sessions.json 吊销全部会话。',
      '',
    ].join('\n'),
  );
}

async function readPassword(argv) {
  const fromArg = argValue(argv, '--password');
  if (fromArg !== undefined) {
    return fromArg;
  }
  const fromEnv = process.env.PSB_PASSWORD;
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return fromEnv;
  }
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    }
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/[\r\n]+$/, '');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question('请输入站长密码：');
  } finally {
    rl.close();
  }
}

async function writePrivateJsonAtomic(filePath, data) {
  const dir = join(filePath, '..');
  await mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await chmod(tmpPath, 0o600).catch(() => undefined);
  try {
    await rename(tmpPath, filePath);
    await chmod(filePath, 0o600).catch(() => undefined);
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function hashPasswordRecord(password) {
  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const hashHex = scryptSync(password, Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  }).toString('hex');
  return {
    version: 1,
    algorithm: 'scrypt',
    params: { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
    saltHex,
    hashHex,
    updatedAt: new Date().toISOString(),
    sessionSecretHex: randomBytes(SECRET_BYTES).toString('hex'),
  };
}

function resolveProjectRoot(argv) {
  const baseDir = process.env.INIT_CWD ?? process.cwd();
  const raw =
    argValue(argv, '--project') ?? process.env.PSB_PROJECT_ROOT ?? process.env.PSB_STUDIO_PROJECT;
  if (raw === undefined || raw.length === 0) {
    return null;
  }
  return resolve(baseDir, raw);
}

async function run() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const asJson = argv.includes('--json');

  if (command === undefined || command === '--help' || command === '-h') {
    printHelp();
    process.exitCode = command === undefined ? 2 : 0;
    return;
  }

  if (command !== 'init-password' && command !== 'reset-password' && command !== 'hash-password') {
    process.stderr.write(`未知子命令：${command}\n`);
    printHelp();
    process.exitCode = 2;
    return;
  }

  const password = await readPassword(argv);
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    process.stderr.write(`密码必须为 1–${MAX_PASSWORD_LENGTH} 字符的非空字符串。\n`);
    process.exitCode = 2;
    return;
  }

  const record = hashPasswordRecord(password);

  if (command === 'hash-password') {
    const encoded = `scrypt$${record.params.N}$${record.params.r}$${record.params.p}$${record.saltHex}$${record.hashHex}`;
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ ok: true, value: { hash: encoded } })}\n`);
    } else {
      process.stdout.write(`${encoded}\n`);
    }
    return;
  }

  const root = resolveProjectRoot(argv);
  if (root === null) {
    process.stderr.write('缺少 --project <dir>（或 PSB_PROJECT_ROOT）。\n');
    process.exitCode = 2;
    return;
  }

  const projectManifest = join(root, 'project.json');
  if (!existsSync(projectManifest)) {
    if (command === 'init-password') {
      if (existsSync(root)) {
        const info = statSync(root);
        if (!info.isDirectory()) {
          process.stderr.write(`项目路径不是目录：${root}\n`);
          process.exitCode = 2;
          return;
        }
        const entries = readdirSync(root).filter((name) => name !== '.studio');
        if (entries.length > 0) {
          process.stderr.write(`目录非空且缺少 project.json，拒绝初始化密码：${root}\n`);
          process.exitCode = 2;
          return;
        }
      }
    } else {
      process.stderr.write(`不是有效的项目根目录（缺 project.json）：${root}\n`);
      process.exitCode = 2;
      return;
    }
  } else {
    // 顺手校验 project.json 可读
    await readFile(projectManifest, 'utf8');
  }

  const studioDir = join(root, '.studio');
  const authFile = join(studioDir, 'auth.json');
  const sessionsFile = join(studioDir, 'sessions.json');

  if (command === 'init-password' && existsSync(authFile)) {
    process.stderr.write(`已存在 ${authFile}；如需重置密码请改用 reset-password。\n`);
    process.exitCode = 2;
    return;
  }

  await writePrivateJsonAtomic(authFile, record);
  if (command === 'reset-password') {
    await writePrivateJsonAtomic(sessionsFile, { version: 1, sessions: [] });
  }

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        value: {
          command,
          authFile,
          sessionsRevoked: command === 'reset-password',
          updatedAt: record.updatedAt,
        },
      })}\n`,
    );
  } else {
    process.stdout.write(
      `${command === 'init-password' ? '已初始化站长密码' : '已重置站长密码并吊销全部既有会话'}：${authFile}\n`,
    );
  }
}

run().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
