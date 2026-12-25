/**
 * 桌面端平台发布凭证保险箱与主进程安全中继（ADR-0106 / ADR-0028）。
 *
 * 安全设计红线：
 * 1. 零第三方依赖，仅通过 Electron 内置 `safeStorage` 调用操作系统原生凭证保险箱加密落盘；
 * 2. 若 `!safeStorage.isEncryptionAvailable()`，明确拒绝并禁止明文降级写入；
 * 3. 任何接口绝不向渲染层返回解密后的明文凭证或密文本体，界面仅看到脱敏尾号；
 * 4. 执行校验 / 计划 / 同步 / 退回时，仅在主进程内存中临时解密并直接向同机 `127.0.0.1:<apiPort>` 发起带令牌请求。
 */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export const VAULT_FILE_NAME = 'deploy-vault.json';
export const VAULT_SCHEMA_VERSION = 1 as const;

export const ALLOWED_VAULT_PLATFORMS = ['cloudflare-pages', 'github-pages', 'alibaba-oss'] as const;
export type VaultPlatform = (typeof ALLOWED_VAULT_PLATFORMS)[number];

export const ALLOWED_DEPLOY_ACTIONS = ['preflight', 'plan', 'sync', 'rollback'] as const;
export type DeployRelayAction = (typeof ALLOWED_DEPLOY_ACTIONS)[number];

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface VaultProfileSummary {
  readonly profileKey: string;
  readonly platform: VaultPlatform;
  readonly maskedHint: string;
  readonly updatedAt: string;
}

export interface VaultStatusResult {
  readonly encryptionAvailable: boolean;
  readonly profiles: Readonly<Record<string, VaultProfileSummary>>;
}

interface StoredVaultEntry {
  readonly platform: VaultPlatform;
  readonly encryptedBase64: string;
  readonly maskedHint: string;
  readonly updatedAt: string;
}

interface StoredVaultFile {
  readonly schemaVersion: typeof VAULT_SCHEMA_VERSION;
  readonly profiles: Readonly<Record<string, StoredVaultEntry>>;
}

const PROFILE_KEY_RE = /^[a-z0-9:_-]{2,80}$/u;
const FORBIDDEN_PROFILE_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
]);
const vaultWriteLocks = new Map<string, Promise<void>>();

function isValidProfileKey(value: string): boolean {
  return PROFILE_KEY_RE.test(value) && !FORBIDDEN_PROFILE_KEYS.has(value.toLowerCase());
}

async function withVaultWriteLock<T>(userDataDir: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(userDataDir);
  const prev = vaultWriteLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((res) => {
    release = res;
  });
  const tail = prev.then(
    () => current,
    () => current,
  );
  vaultWriteLocks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (vaultWriteLocks.get(key) === tail) {
      vaultWriteLocks.delete(key);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isVaultPlatform(value: unknown): value is VaultPlatform {
  return (
    typeof value === 'string' && (ALLOWED_VAULT_PLATFORMS as readonly string[]).includes(value)
  );
}

export function isDeployRelayAction(value: unknown): value is DeployRelayAction {
  return typeof value === 'string' && (ALLOWED_DEPLOY_ACTIONS as readonly string[]).includes(value);
}

function maskTail(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length < 6) {
    return '••••';
  }
  return `••••${trimmed.slice(-4)}`;
}

function validateAndNormalizeCredentials(
  platform: VaultPlatform,
  rawCreds: unknown,
):
  | {
      readonly ok: true;
      readonly normalized: Record<string, string>;
      readonly maskedHint: string;
      readonly rawSecrets: readonly string[];
    }
  | { readonly ok: false; readonly reason: 'invalid-credentials' } {
  if (!isRecord(rawCreds)) {
    return { ok: false, reason: 'invalid-credentials' };
  }
  if (platform === 'cloudflare-pages') {
    const apiToken = typeof rawCreds['apiToken'] === 'string' ? rawCreds['apiToken'].trim() : '';
    if (apiToken === '') return { ok: false, reason: 'invalid-credentials' };
    return {
      ok: true,
      normalized: { apiToken },
      maskedHint: maskTail(apiToken),
      rawSecrets: [apiToken],
    };
  }
  if (platform === 'github-pages') {
    const token = typeof rawCreds['token'] === 'string' ? rawCreds['token'].trim() : '';
    if (token === '') return { ok: false, reason: 'invalid-credentials' };
    return {
      ok: true,
      normalized: { token },
      maskedHint: maskTail(token),
      rawSecrets: [token],
    };
  }
  const accessKeyId =
    typeof rawCreds['accessKeyId'] === 'string' ? rawCreds['accessKeyId'].trim() : '';
  const accessKeySecret =
    typeof rawCreds['accessKeySecret'] === 'string' ? rawCreds['accessKeySecret'].trim() : '';
  if (accessKeyId === '' || accessKeySecret === '') {
    return { ok: false, reason: 'invalid-credentials' };
  }
  return {
    ok: true,
    normalized: { accessKeyId, accessKeySecret },
    maskedHint: `ID ${maskTail(accessKeyId)}`,
    rawSecrets: [accessKeyId, accessKeySecret],
  };
}

function scrubSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const sec of secrets) {
    if (sec.length >= 4) {
      out = out.replaceAll(sec, '[REDACTED]');
    }
  }
  return out.replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/giu, 'Bearer [REDACTED]');
}

function scrubSecretsInValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') {
    return scrubSecrets(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSecretsInValue(item, secrets));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = scrubSecretsInValue(v, secrets);
    }
    return out;
  }
  return value;
}

async function readVaultFile(userDataDir: string): Promise<StoredVaultFile> {
  const filePath = join(userDataDir, VAULT_FILE_NAME);
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    if (
      !isRecord(raw) ||
      raw['schemaVersion'] !== VAULT_SCHEMA_VERSION ||
      !isRecord(raw['profiles'])
    ) {
      return {
        schemaVersion: VAULT_SCHEMA_VERSION,
        profiles: Object.create(null) as Record<string, StoredVaultEntry>,
      };
    }
    const cleanProfiles = Object.create(null) as Record<string, StoredVaultEntry>;
    for (const [k, v] of Object.entries(raw['profiles'])) {
      if (!isValidProfileKey(k) || !isRecord(v)) continue;
      if (
        !isVaultPlatform(v['platform']) ||
        typeof v['encryptedBase64'] !== 'string' ||
        typeof v['maskedHint'] !== 'string' ||
        typeof v['updatedAt'] !== 'string'
      ) {
        continue;
      }
      cleanProfiles[k] = {
        platform: v['platform'],
        encryptedBase64: v['encryptedBase64'],
        maskedHint: v['maskedHint'],
        updatedAt: v['updatedAt'],
      };
    }
    return { schemaVersion: VAULT_SCHEMA_VERSION, profiles: cleanProfiles };
  } catch {
    return {
      schemaVersion: VAULT_SCHEMA_VERSION,
      profiles: Object.create(null) as Record<string, StoredVaultEntry>,
    };
  }
}

async function writeVaultFileAtomic(userDataDir: string, vault: StoredVaultFile): Promise<void> {
  const filePath = join(userDataDir, VAULT_FILE_NAME);
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${String(process.pid)}-${String(Date.now())}-${randomBytes(8).toString('hex')}`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(vault, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await chmod(tmpPath, 0o600).catch(() => undefined);
    await rename(tmpPath, filePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

export async function listVaultStatus(
  userDataDir: string,
  adapter: SafeStorageAdapter,
): Promise<VaultStatusResult> {
  const vault = await readVaultFile(userDataDir);
  const profiles: Record<string, VaultProfileSummary> = {};
  for (const [profileKey, entry] of Object.entries(vault.profiles)) {
    profiles[profileKey] = {
      profileKey,
      platform: entry.platform,
      maskedHint: entry.maskedHint,
      updatedAt: entry.updatedAt,
    };
  }
  return {
    encryptionAvailable: adapter.isEncryptionAvailable(),
    profiles,
  };
}

export type SaveVaultSecretResult =
  | { readonly ok: true; readonly summary: VaultProfileSummary }
  | {
      readonly ok: false;
      readonly reason: 'bad-input' | 'invalid-credentials' | 'encryption-unavailable' | 'io-error';
    };

export async function saveVaultSecret(
  userDataDir: string,
  adapter: SafeStorageAdapter,
  rawInput: unknown,
  now: () => Date = () => new Date(),
): Promise<SaveVaultSecretResult> {
  if (!isRecord(rawInput)) {
    return { ok: false, reason: 'bad-input' };
  }
  const profileKey =
    typeof rawInput['profileKey'] === 'string' ? rawInput['profileKey'].trim() : '';
  const platform = rawInput['platform'];
  if (!isValidProfileKey(profileKey) || !isVaultPlatform(platform)) {
    return { ok: false, reason: 'bad-input' };
  }

  const credCheck = validateAndNormalizeCredentials(platform, rawInput['credentials']);
  if (!credCheck.ok) {
    return { ok: false, reason: credCheck.reason };
  }

  if (!adapter.isEncryptionAvailable()) {
    return { ok: false, reason: 'encryption-unavailable' };
  }

  try {
    const encrypted = adapter.encryptString(JSON.stringify(credCheck.normalized));
    const updatedAt = now().toISOString();
    return await withVaultWriteLock(userDataDir, async () => {
      const vault = await readVaultFile(userDataDir);
      const nextProfiles = Object.assign(
        Object.create(null) as Record<string, StoredVaultEntry>,
        vault.profiles,
        {
          [profileKey]: {
            platform,
            encryptedBase64: encrypted.toString('base64'),
            maskedHint: credCheck.maskedHint,
            updatedAt,
          },
        },
      );
      await writeVaultFileAtomic(userDataDir, {
        schemaVersion: VAULT_SCHEMA_VERSION,
        profiles: nextProfiles,
      });
      return {
        ok: true,
        summary: {
          profileKey,
          platform,
          maskedHint: credCheck.maskedHint,
          updatedAt,
        },
      };
    });
  } catch {
    return { ok: false, reason: 'io-error' };
  }
}

export async function deleteVaultSecret(
  userDataDir: string,
  rawProfileKey: unknown,
): Promise<{ readonly ok: boolean }> {
  if (typeof rawProfileKey !== 'string' || !isValidProfileKey(rawProfileKey.trim())) {
    return { ok: false };
  }
  const profileKey = rawProfileKey.trim();
  return withVaultWriteLock(userDataDir, async () => {
    const vault = await readVaultFile(userDataDir);
    if (!Object.hasOwn(vault.profiles, profileKey)) {
      return { ok: true };
    }
    const nextProfiles = Object.assign(
      Object.create(null) as Record<string, StoredVaultEntry>,
      vault.profiles,
    );
    delete nextProfiles[profileKey];
    await writeVaultFileAtomic(userDataDir, {
      schemaVersion: VAULT_SCHEMA_VERSION,
      profiles: nextProfiles,
    });
    return { ok: true };
  });
}

export async function runStudioDeployWithVault(input: {
  readonly userDataDir: string;
  readonly adapter: SafeStorageAdapter;
  readonly session: { readonly apiPort: number; readonly token: string } | null;
  readonly rawRequest: unknown;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}): Promise<unknown> {
  if (input.session === null) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'no-active-session' },
    };
  }
  if (!isRecord(input.rawRequest)) {
    return { ok: false, errorKind: 'usage', usage: { reason: 'bad-request' } };
  }
  const action = input.rawRequest['action'];
  const profileKey =
    typeof input.rawRequest['profileKey'] === 'string' ? input.rawRequest['profileKey'].trim() : '';
  if (!isDeployRelayAction(action) || !isValidProfileKey(profileKey)) {
    return { ok: false, errorKind: 'usage', usage: { reason: 'invalid-action-or-profile' } };
  }

  if (!input.adapter.isEncryptionAvailable()) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'encryption-unavailable' },
    };
  }

  const vault = await readVaultFile(input.userDataDir);
  if (!Object.hasOwn(vault.profiles, profileKey)) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'vault-missing' },
    };
  }
  const entry = vault.profiles[profileKey];
  if (entry === undefined) {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'vault-missing' },
    };
  }

  const bodyPayload = isRecord(input.rawRequest['payload']) ? input.rawRequest['payload'] : {};
  if (!isRecord(bodyPayload['target']) || bodyPayload['target']['platform'] !== entry.platform) {
    return { ok: false, errorKind: 'usage', usage: { reason: 'platform-mismatch' } };
  }

  let decryptedCredentials: Record<string, string>;
  const rawSecrets: string[] = [];
  try {
    const plain = input.adapter.decryptString(Buffer.from(entry.encryptedBase64, 'base64'));
    const parsed = JSON.parse(plain) as unknown;
    if (!isRecord(parsed)) {
      return {
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'vault-corrupted' },
      };
    }
    decryptedCredentials = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        decryptedCredentials[k] = v;
        rawSecrets.push(v);
      }
    }
  } catch {
    return {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'vault-decrypt-failed' },
    };
  }

  const scrubList = [...rawSecrets, input.session.token];
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(
      `http://127.0.0.1:${String(input.session.apiPort)}/api/deploy/${action}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-psb-token': input.session.token,
        },
        body: JSON.stringify({
          ...bodyPayload,
          credentials: decryptedCredentials,
        }),
        signal: AbortSignal.timeout(input.timeoutMs ?? 120_000),
      },
    );
    const json = (await res.json()) as unknown;
    return scrubSecretsInValue(json, scrubList);
  } catch (err) {
    const msg = scrubSecrets(err instanceof Error ? err.message : String(err), scrubList);
    return {
      ok: false,
      errorKind: 'env',
      message: msg,
    };
  }
}
