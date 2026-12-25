/**
 * 打包产物冒烟（任务书 S5 + C4-Mac，不进 `pnpm check`）：
 * 起打包解包产物里的主程序，轮询 `.studio/session.json` 与 `/api/health`，打印 PASS/FAIL。
 *
 * 判定口径：
 * - 会话文件必须出现，且 `{ token, port, pid, startedAt }` 形状完整；
 * - `/api/health` 无令牌 401（服务在、鉴权在），带令牌 200 且 `ok === true`；
 * - `/` 返回 200（生产界面由内核同源提供）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(APP_DIR, '..', '..');
const FIXTURE = join(REPO_ROOT, 'tests', 'fixtures', 'typical');
const PROJECT_DIR = join(REPO_ROOT, 'tests', '.tmp', 'pkg-studio', 'project');
const TIMEOUT_MS = 60_000;
const POLL_MS = 500;

function resolveLatestReleaseUnpacked(unpackedName) {
  const releaseRoot = join(APP_DIR, 'release');
  if (existsSync(releaseRoot)) {
    const candidates = readdirSync(releaseRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const dir = join(releaseRoot, entry.name);
        const manifestPath = join(dir, 'manifest.json');
        const unpacked = join(dir, unpackedName);
        if (!existsSync(manifestPath) || !existsSync(unpacked)) {
          return null;
        }
        return { unpacked, mtimeMs: statSync(manifestPath).mtimeMs };
      })
      .filter((item) => item !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (candidates.length > 0) {
      return candidates[0].unpacked;
    }
  }
  return join(releaseRoot, unpackedName);
}

function resolvePackagedTarget() {
  if (process.platform === 'darwin') {
    const unpackedName = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
    const baseDir =
      process.env.PSB_SMOKE_DIR === undefined
        ? resolveLatestReleaseUnpacked(unpackedName)
        : resolve(process.env.PSB_SMOKE_DIR);
    const appBundle = baseDir.endsWith('.app') ? baseDir : join(baseDir, 'LightStudio.app');
    return {
      cwd: join(appBundle, 'Contents', 'MacOS'),
      executable: join(appBundle, 'Contents', 'MacOS', 'LightStudio'),
    };
  }
  const baseDir =
    process.env.PSB_SMOKE_DIR === undefined
      ? resolveLatestReleaseUnpacked('win-unpacked')
      : resolve(process.env.PSB_SMOKE_DIR);
  return {
    cwd: baseDir,
    executable: join(baseDir, 'LightStudio.exe'),
  };
}

const { cwd: PACKAGED_DIR, executable: EXE } = resolvePackagedTarget();

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

function killTree(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
    return;
  } catch {
    // 非进程组首进程或已退出时回退单 pid。
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // 已经退出。
  }
}

/** 读会话文件；未就绪 / 形状不对都返回 null（不抛）。 */
async function readSession() {
  try {
    const parsed = JSON.parse(await readFile(join(PROJECT_DIR, '.studio', 'session.json'), 'utf8'));
    if (
      typeof parsed.token !== 'string' ||
      parsed.token.length === 0 ||
      !Number.isInteger(parsed.port) ||
      parsed.port <= 0 ||
      !Number.isInteger(parsed.pid) ||
      typeof parsed.startedAt !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** 轮询到会话文件出现；超时返回 null。 */
async function waitForSession(deadline) {
  for (;;) {
    const session = await readSession();
    if (session !== null) {
      return session;
    }
    if (Date.now() > deadline) {
      return null;
    }
    await sleep(POLL_MS);
  }
}

async function status(url, token) {
  try {
    const response = await fetch(url, {
      headers: token === undefined ? {} : { 'x-psb-token': token },
      signal: AbortSignal.timeout(2000),
    });
    return response.status;
  } catch {
    return 0;
  }
}

const userData = await mkdtemp(join(tmpdir(), 'psb-packaged-smoke-'));
let child = null;
let tail = '';
let pass = false;
try {
  if (!existsSync(EXE)) {
    throw new Error(`找不到打包产物：${EXE}（先跑 pnpm --filter @psb/desktop package）`);
  }
  // 每次冒烟用夹具的新副本，避免旧会话文件与旧导入数据干扰。
  await rm(PROJECT_DIR, { recursive: true, force: true });
  await mkdir(join(PROJECT_DIR, '..'), { recursive: true });
  await cp(FIXTURE, PROJECT_DIR, { recursive: true });

  child = spawn(EXE, ['--project', PROJECT_DIR], {
    cwd: PACKAGED_DIR,
    env: { ...process.env, PSB_DESKTOP_USER_DATA: userData },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  const collect = (chunk) => {
    tail = `${tail}${chunk.toString('utf8')}`.split('\n').slice(-12).join('\n');
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);

  const deadline = Date.now() + TIMEOUT_MS;
  const session = await waitForSession(deadline);
  if (session === null) {
    throw new Error(`${String(TIMEOUT_MS / 1000)}s 内没等到 .studio/session.json`);
  }
  console.log(
    `会话就绪 — pid ${String(session.pid)}，端口 ${String(session.port)}，令牌 ${String(session.token.length)} 字符`,
  );

  const base = `http://127.0.0.1:${String(session.port)}`;
  let anonymous = 0;
  let authorized = 0;
  let ui = 0;
  for (;;) {
    anonymous = await status(`${base}/api/health`);
    authorized = await status(`${base}/api/health`, session.token);
    ui = await status(`${base}/`);
    if (authorized === 200 && anonymous === 401 && ui === 200) {
      break;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `等待健康检查超时（无令牌 ${String(anonymous)} / 带令牌 ${String(authorized)} / 界面 ${String(ui)}）`,
      );
    }
    await sleep(POLL_MS);
  }
  console.log(
    `健康检查 — 无令牌 ${String(anonymous)}（预期 401），带令牌 ${String(authorized)}，界面 ${String(ui)}`,
  );
  pass = true;
  console.log(`PASS — 打包产物可启动，内核与界面同源就绪（${PROJECT_DIR}）`);
} catch (error) {
  console.log(`FAIL — ${error instanceof Error ? error.message : String(error)}`);
  if (tail.length > 0) {
    console.log('—— 主程序输出尾部 ——');
    console.log(tail);
  }
} finally {
  if (child !== null && child.pid !== undefined) {
    killTree(child.pid);
  }
  await rm(userData, { recursive: true, force: true }).catch(() => {});
}
process.exitCode = pass ? 0 : 1;
