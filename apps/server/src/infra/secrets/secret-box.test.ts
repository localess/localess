import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadConfig } from '../config/config.js';
import { createSecretBox, keyIdOf, rotateSecretFile, sealedKeyId, SecretBoxUnavailableError, SecretUnreadableError } from './secret-box.js';

const KEY = 'k'.repeat(32);
const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'localess-secret-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await chmod(dir, 0o700).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }
});

describe('createSecretBox', () => {
  it('opens what it sealed, with a fresh IV each time', async () => {
    const box = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: KEY, LOCALESS_DATA_DIR: await tempDir() }));
    const sealed = box.seal('x', 'deepl');
    // The key's id, a fingerprint: never the key.
    expect(sealed).toMatch(/^v1\.[\w-]{8}\.[\w-]+\.[\w-]+\.[\w-]*$/);
    expect(sealedKeyId(sealed)).toBe(keyIdOf(KEY));
    expect(sealed).not.toContain(KEY);
    expect(box.open(sealed, 'deepl')).toBe('x');
    expect(box.seal('x', 'deepl')).not.toBe(sealed);
  });

  it('refuses another integration id or another key', async () => {
    const dataDir = await tempDir();
    const box = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: KEY, LOCALESS_DATA_DIR: dataDir }));
    const sealed = box.seal('secret', 'deepl');
    expect(() => box.open(sealed, 'unsplash')).toThrow(SecretUnreadableError);
    const other = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: 'o'.repeat(32), LOCALESS_DATA_DIR: dataDir }));
    expect(() => other.open(sealed, 'deepl')).toThrow(SecretUnreadableError);
    expect(() => box.open('garbage', 'deepl')).toThrow(SecretUnreadableError);
  });

  it('generates secret.key (mode 0600) in the data dir once and reads it back', async () => {
    const dataDir = await tempDir();
    const first = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(first.available).toBe(true);
    expect((await stat(join(dataDir, 'secret.key'))).mode & 0o777).toBe(0o600);
    const second = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(second.open(first.seal('v', 'unsplash'), 'unsplash')).toBe('v');
  });

  it('is unavailable, without throwing, when the data dir is not writable and no key is set', async () => {
    const dataDir = await tempDir();
    await chmod(dataDir, 0o500);
    const box = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(box.available).toBe(false);
    expect(box.reason).toMatch(/LOCALESS_SECRET_KEY/);
    expect(() => box.seal('v', 'deepl')).toThrow(SecretBoxUnavailableError);
  });

  it('refuses an empty or truncated secret.key instead of using it as a key', async () => {
    const dataDir = await tempDir();
    await writeFile(join(dataDir, 'secret.key'), '');
    const empty = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(empty.available).toBe(false);
    expect(empty.reason).toMatch(/secret\.key/);
    await writeFile(join(dataDir, 'secret.key'), 'short\n');
    expect((await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }))).available).toBe(false);
  });

  it('gives instances generating the key at the same time one and the same key', async () => {
    const dataDir = await tempDir();
    const boxes = await Promise.all(Array.from({ length: 8 }, () => createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }))));
    expect(boxes.every(it => it.available)).toBe(true);
    const sealed = boxes[0].seal('v', 'deepl');
    for (const box of boxes) expect(box.open(sealed, 'deepl')).toBe('v');
  });
});

describe('key rotation', () => {
  const OLD = 'o'.repeat(32);
  const NEW = 'n'.repeat(32);

  it('opens what a previous key sealed, and seals with the current one', async () => {
    const dataDir = await tempDir();
    const before = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: OLD, LOCALESS_DATA_DIR: dataDir }));
    const sealed = before.seal('v', 'deepl');
    const after = await createSecretBox(
      loadConfig({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: ` ${OLD} ,`, LOCALESS_DATA_DIR: dataDir }),
    );
    expect(after.currentKeyId).toBe(keyIdOf(NEW));
    expect(after.keyIds).toEqual([keyIdOf(NEW), keyIdOf(OLD)]);
    expect(after.open(sealed, 'deepl')).toBe('v');
    expect(sealedKeyId(after.seal('v', 'deepl'))).toBe(keyIdOf(NEW));
    // Without the previous key, the value names a key this server doesn't have.
    const without = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: NEW, LOCALESS_DATA_DIR: dataDir }));
    expect(() => without.open(sealed, 'deepl')).toThrow(new RegExp(`key ${keyIdOf(OLD)}`));
  });

  it('counts the same key given twice once', async () => {
    const box = await createSecretBox(
      loadConfig({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: `${NEW},${OLD},${OLD}`, LOCALESS_DATA_DIR: await tempDir() }),
    );
    expect(box.keyIds).toEqual([keyIdOf(NEW), keyIdOf(OLD)]);
  });

  it('refuses a previous key shorter than 32 characters', () => {
    expect(() => loadConfig({ LOCALESS_SECRET_KEY: NEW, LOCALESS_SECRET_KEY_PREVIOUS: `${OLD},short` })).toThrow(
      /LOCALESS_SECRET_KEY_PREVIOUS/,
    );
  });

  it('reads secret.key as the current key, then previous ones, skipping blank lines and comments', async () => {
    const dataDir = await tempDir();
    await writeFile(join(dataDir, 'secret.key'), `${NEW}\n\n# rotated 2026-12-13\n${OLD}\n`);
    const box = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(box.keyIds).toEqual([keyIdOf(NEW), keyIdOf(OLD)]);
    const old = await createSecretBox(loadConfig({ LOCALESS_SECRET_KEY: OLD, LOCALESS_DATA_DIR: dataDir }));
    expect(box.open(old.seal('v', 'deepl'), 'deepl')).toBe('v');
  });

  it('rotateSecretFile puts a new key first and keeps the ones before (mode 0600)', async () => {
    const dataDir = await tempDir();
    const first = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    const sealed = first.seal('v', 'deepl');
    const rotated = await rotateSecretFile(dataDir);
    expect(rotated.previous).toEqual([first.currentKeyId]);
    expect(rotated.current).not.toBe(first.currentKeyId);
    expect((await stat(join(dataDir, 'secret.key'))).mode & 0o777).toBe(0o600);
    expect((await readFile(join(dataDir, 'secret.key'), 'utf8')).trim().split('\n')).toHaveLength(2);
    const second = await createSecretBox(loadConfig({ LOCALESS_DATA_DIR: dataDir }));
    expect(second.currentKeyId).toBe(rotated.current);
    expect(second.open(sealed, 'deepl')).toBe('v');
  });

  it('rotateSecretFile refuses a missing secret.key rather than creating one', async () => {
    await expect(rotateSecretFile(await tempDir())).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('sealedKeyId answers undefined for what is not a sealed value', () => {
    expect(sealedKeyId('plain')).toBeUndefined();
    expect(sealedKeyId('v1.a.b.c')).toBeUndefined();
    expect(sealedKeyId('v2.abcdefgh.b.c.d')).toBeUndefined();
  });
});
