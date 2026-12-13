import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { link, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { AppConfig } from '../config/config.js';

export const SECRET_BOX = Symbol('SECRET_BOX');

/** Saving a secret while the box has no key (data dir not writable, no LOCALESS_SECRET_KEY). */
export class SecretBoxUnavailableError extends Error {}

/** A sealed value this box can't open: another key, another integration id, or damaged data. */
export class SecretUnreadableError extends Error {}

/**
 * Encrypts the keys saved in the UI: integration keys, webhook secrets and header values (AES-256-GCM, a random IV per
 * value, what the value belongs to as associated data: the integration id, `webhook:<id>:…`). Protects them in a database dump or backup; not from someone who controls the server, who can read the secret.
 *
 * Rotation: one current key seals; keys from before a rotation (LOCALESS_SECRET_KEY_PREVIOUS, the later lines of
 * secret.key) only open. Each sealed value names the key that sealed it (`v1.<keyId>.<iv>.<tag>.<data>`, the id a
 * fingerprint, never the key), so `localess secret:reseal` knows what to move and `localess check` what is left.
 */
export interface SecretBox {
  readonly available: boolean;
  /** Why the box is unavailable, for the admin. */
  readonly reason?: string;
  /** The id of the key that seals; undefined when unavailable. */
  readonly currentKeyId?: string;
  /** Every key id this box opens with, the current one first. */
  readonly keyIds: readonly string[];
  seal(plain: string, aad: string): string;
  open(sealed: string, aad: string): string;
}

/** The keys a box is made from: LOCALESS_SECRET_KEY (else secret.key), then LOCALESS_SECRET_KEY_PREVIOUS. */
export type SecretBoxConfig = Pick<AppConfig, 'secretKey' | 'dataDir'> & { secretKeysPrevious?: readonly string[] };

const VERSION = 'v1';
const SECRET_FILE = 'secret.key';

/** Where the generated secret lives. */
export const secretFile = (dataDir: string): string => join(dataDir, SECRET_FILE);

/** The id of the key that sealed `sealed`; undefined when it isn't a sealed value. */
export function sealedKeyId(sealed: string): string | undefined {
  const parts = sealed.split('.');
  return parts.length === 5 && parts[0] === VERSION && parts[1] ? parts[1] : undefined;
}

/** A key's id: a fingerprint that names it in sealed values and in `localess check`, and gives nothing of it away. */
export function keyIdOf(secret: string): string {
  return createHash('sha256').update('localess-secret-key-id:').update(secret, 'utf8').digest('base64url').slice(0, 8);
}

/**
 * The current secret from LOCALESS_SECRET_KEY, else the first line of `$LOCALESS_DATA_DIR/secret.key`, generated there
 * when missing (unless `create` is false: the health check reads, never writes). The other lines of secret.key and
 * LOCALESS_SECRET_KEY_PREVIOUS only open.
 */
export async function createSecretBox(config: SecretBoxConfig, create = true): Promise<SecretBox> {
  const previous = config.secretKeysPrevious ?? [];
  if (config.secretKey) return keyBox([config.secretKey, ...previous]);
  const path = secretFile(config.dataDir);
  try {
    return keyBox([...(create ? await readOrCreateSecrets(path) : await readSecrets(path)), ...previous]);
  } catch (error) {
    const reason = `Can't read or create ${path} (${(error as NodeJS.ErrnoException).code ?? 'error'}): keep the data directory writable and persistent, or set LOCALESS_SECRET_KEY.`;
    return unavailableBox(reason);
  }
}

/** A secret shorter than this is not used (as LOCALESS_SECRET_KEY's minimum): an empty or cut file would be a known key. */
const SECRET_MIN_LENGTH = 32;

/** One key per line, the current one first; blank lines and `#` comments are skipped. */
async function readSecrets(path: string): Promise<string[]> {
  const secrets = (await readFile(path, 'utf8'))
    .split('\n')
    .map(it => it.trim())
    .filter(it => it && !it.startsWith('#'));
  if (!secrets.length || secrets.some(it => it.length < SECRET_MIN_LENGTH)) {
    throw Object.assign(new Error(`${path} is empty or has a key that is too short`), { code: 'ESHORT' });
  }
  return secrets;
}

const newSecret = (): string => randomBytes(32).toString('base64');

async function readOrCreateSecrets(path: string): Promise<string[]> {
  try {
    return await readSecrets(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await mkdir(dirname(path), { recursive: true });
  // Written whole to a file of its own, then linked into place: another instance never reads it half written, and
  // `link` fails (EEXIST) when one was first, whose key everyone then uses.
  const temporary = temporaryFile(path);
  await writeFile(temporary, `${newSecret()}\n`, { mode: 0o600, flag: 'wx' });
  try {
    await link(temporary, path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
  return readSecrets(path);
}

const temporaryFile = (path: string): string => `${path}.${process.pid}.${randomBytes(4).toString('hex')}`;

/**
 * `localess secret:rotate` without LOCALESS_SECRET_KEY: a new key on secret.key's first line, the ones before kept
 * below it (they still open). Replaced whole (rename), so a reader sees the old file or the new one. Answers the new
 * key's id and the ids of the keys kept.
 */
export async function rotateSecretFile(dataDir: string): Promise<{ current: string; previous: string[] }> {
  const path = secretFile(dataDir);
  const kept = await readSecrets(path);
  const secret = newSecret();
  const temporary = temporaryFile(path);
  await writeFile(temporary, [secret, ...kept].map(it => `${it}\n`).join(''), { mode: 0o600, flag: 'wx' });
  try {
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  return { current: keyIdOf(secret), previous: kept.map(keyIdOf) };
}

/** The first secret seals; every one opens what it sealed. The same key twice counts once. */
function keyBox(secrets: readonly string[]): SecretBox {
  const keys = new Map<string, Buffer>();
  for (const secret of secrets) {
    const id = keyIdOf(secret);
    if (!keys.has(id)) keys.set(id, createHash('sha256').update(secret, 'utf8').digest());
  }
  const [[currentKeyId, currentKey]] = keys;
  return {
    available: true,
    currentKeyId,
    keyIds: [...keys.keys()],
    seal(plain, aad) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', currentKey, iv);
      cipher.setAAD(Buffer.from(aad, 'utf8'));
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return [VERSION, currentKeyId, ...[iv, cipher.getAuthTag(), data].map(it => it.toString('base64url'))].join('.');
    },
    open(sealed, aad) {
      const keyId = sealedKeyId(sealed);
      if (!keyId) throw new SecretUnreadableError('Unknown sealed value');
      const key = keys.get(keyId);
      if (!key) throw new SecretUnreadableError(`Sealed with key ${keyId}, which this server doesn't have`);
      const [, , iv, tag, data] = sealed.split('.');
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
        decipher.setAAD(Buffer.from(aad, 'utf8'));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
      } catch {
        throw new SecretUnreadableError('The sealed value cannot be opened with this key');
      }
    },
  };
}

function unavailableBox(reason: string): SecretBox {
  return {
    available: false,
    reason,
    keyIds: [],
    seal() {
      throw new SecretBoxUnavailableError(reason);
    },
    open() {
      throw new SecretUnreadableError(reason);
    },
  };
}
