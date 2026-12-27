import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { INTEGRATIONS } from '@localess/shared';
import { count, eq, sql } from 'drizzle-orm';

import type { AppConfig } from '../infra/config/config.js';
import type { Database } from '../infra/database/database.module.js';
import { newUuid } from '../infra/database/id.js';
import { integrationSettings, users } from '../infra/database/schema.js';
import { createSecretBox, sealedKeyId, type SecretBox, secretFile } from '../infra/secrets/secret-box.js';
import type { StorageDriver } from '../infra/storage/storage.driver.js';
import type { IntegrationSettingEntity } from '../shared/entities/integration-setting.entity.js';
import { SealedValueRepository } from '../shared/repositories/sealed-value.repository.js';
import { errorMessage } from '../shared/utils/error-message.js';

export type CheckStatus = 'ok' | 'warn' | 'fail';
export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
}

/**
 * What a self-hosted install has and lacks (replaces the GCP-oriented `localess:check`). Runs after
 * the CLI context booted, so the database is reachable and migrated by the time this runs.
 */
export async function runChecks(config: AppConfig, db: Database, storage: StorageDriver): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const add = (name: string, status: CheckStatus, detail: string) => results.push({ name, status, detail });

  // Booting refused an older server already (`migrateDatabase`), so this only names the version.
  const { rows } = (await db.execute(sql`select current_setting('server_version') as version`)) as unknown as {
    rows: { version: string }[];
  };
  const version = rows[0].version.split(' ')[0];
  add(
    'database',
    'ok',
    'url' in config.database
      ? `Postgres ${version}, reachable, migrations applied`
      : `embedded Postgres ${version} in ${config.database.embedded.dataDir}, migrations applied`,
  );

  const [{ admins }] = await db.select({ admins: count() }).from(users).where(eq(users.role, 'admin'));
  add(
    'admin user',
    admins > 0 ? 'ok' : 'fail',
    admins > 0 ? `${admins} admin(s)` : 'none — create one with `admin:create --email <email>`',
  );

  try {
    await checkStorage(storage);
    add('storage', 'ok', `writable (${storage.name})`);
  } catch (error) {
    add('storage', 'fail', `not usable (${storage.name}): ${errorMessage(error)}`);
  }

  try {
    await promisify(execFile)(config.ffmpegPath ?? 'ffmpeg', ['-version']);
    add('ffmpeg', 'ok', 'available (video thumbnails)');
  } catch {
    add('ffmpeg', 'warn', 'not found — video thumbnails will fail (install ffmpeg or set LOCALESS_FFMPEG_PATH)');
  }

  add(
    'password reset email',
    config.smtp ? 'ok' : 'warn',
    config.smtp ? 'SMTP configured' : 'no SMTP — admins create reset links in Admin → Users',
  );
  results.push(...(await integrationChecks(config, db)));
  add(
    'trusted proxies',
    'ok',
    config.trustProxy ? `X-Forwarded-* believed from ${config.trustProxy.join(', ')}` : 'none — X-Forwarded-* ignored',
  );
  if (!config.publicUrl) {
    add('public url', 'warn', 'LOCALESS_PUBLIC_URL unset — links use the request origin (set it behind a proxy; required with SMTP)');
  }
  return results;
}

/** Everything the server does with storage, on an object of its own: each needs its own permission on a bucket. */
async function checkStorage(storage: StorageDriver): Promise<void> {
  const folder = `.localess-check-${newUuid()}/`;
  const key = `${folder}file`;
  const step = async <T>(what: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw new Error(`${what} failed: ${errorMessage(error)}`, { cause: error });
    }
  };
  await step('writing', () => storage.put(key, Buffer.from('ok')));
  const back = await step('reading', () => storage.read(key));
  if (back?.toString() !== 'ok') throw new Error('what was written could not be read back');
  await step('listing and deleting', () => storage.deletePrefix(folder));
  // Without the right to list a bucket, S3 refuses to say that an object is missing: a 404 would become an error.
  if (await step('asking for a missing file', () => storage.read(key))) throw new Error('the deleted file is still there');
}

/**
 * One row per integration (env, UI, UI (not verified), key rejected, quota reached, key unreadable, switched off, off),
 * and the secret that encrypts the keys saved in the UI.
 */
async function integrationChecks(config: AppConfig, db: Database): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const rows = new Map((await db.select().from(integrationSettings)).map(it => [it.id, it]));
  const box = await createSecretBox(config, false);
  const opens = (row: IntegrationSettingEntity) => {
    try {
      box.open(row.secrets, row.id);
      return true;
    } catch {
      return false;
    }
  };
  for (const definition of INTEGRATIONS) {
    const row = rows.get(definition.id);
    const add = (status: CheckStatus, detail: string) => results.push({ name: definition.name, status, detail });
    if (config.integrationEnv[definition.id]) add('ok', `env (${definition.lockEnv.join(', ')})`);
    else if (!row) add('warn', `off (connect it in Admin → Settings → Integrations, or set ${definition.lockEnv.join(', ')})`);
    else if (!opens(row))
      add(
        'warn',
        'key unreadable: enter it again, or give back the key that sealed it (LOCALESS_SECRET_KEY, secret.key, or LOCALESS_SECRET_KEY_PREVIOUS after a rotation)',
      );
    else if (!row.enabled) add('warn', 'UI, switched off');
    else if (row.status === 'unverified') add('warn', 'UI (not verified)');
    else if (row.status === 'rejected') add('warn', `key rejected${row.statusMessage ? `: ${row.statusMessage}` : ''}`);
    else if (row.status === 'quota') add('warn', `quota reached${row.statusMessage ? `: ${row.statusMessage}` : ''}`);
    else add('ok', 'UI');
  }
  if (config.secretKey) results.push({ name: 'secret key', status: 'ok', detail: 'LOCALESS_SECRET_KEY' });
  else if (box.available) {
    results.push({
      name: 'secret key',
      status: 'warn',
      detail: `generated in ${secretFile(config.dataDir)}: keep the data directory persistent, and back it up apart from the database`,
    });
  } else {
    results.push({ name: 'secret key', status: 'ok', detail: 'not needed yet (generated when a key is first saved in the UI)' });
  }
  const rotation = await rotationCheck(db, box);
  if (rotation) results.push(rotation);
  return results;
}

/**
 * Where a key rotation stands: values still sealed with a previous key (run `secret:reseal`), with a key this server
 * doesn't have, or previous keys that seal nothing any more (can go). Nothing to say without previous keys or values on them.
 */
async function rotationCheck(db: Database, box: SecretBox): Promise<CheckResult | undefined> {
  if (!box.available) return undefined;
  const counts = new Map<string, number>();
  for (const { sealed } of await new SealedValueRepository(db).findAll()) {
    const keyId = sealedKeyId(sealed) ?? 'unknown';
    counts.set(keyId, (counts.get(keyId) ?? 0) + 1);
  }
  const previous = box.keyIds.filter(it => it !== box.currentKeyId);
  const onPrevious = previous.filter(it => counts.has(it));
  const unknown = [...counts.keys()].filter(it => !box.keyIds.includes(it));
  const list = (ids: string[]) => ids.map(it => `${it} (${counts.get(it)})`).join(', ');
  const name = 'secret key rotation';
  if (unknown.length) {
    return {
      name,
      status: 'warn',
      detail: `values sealed with keys this server doesn't have: ${list(unknown)}; add the key to LOCALESS_SECRET_KEY_PREVIOUS, or enter them again`,
    };
  }
  if (onPrevious.length) {
    return {
      name,
      status: 'warn',
      detail: `values still sealed with previous keys ${list(onPrevious)}: restart, or run \`secret:reseal\` (current key ${box.currentKeyId})`,
    };
  }
  if (previous.length) {
    return {
      name,
      status: 'ok',
      detail: `every value is on the current key ${box.currentKeyId}; previous keys ${previous.join(', ')} seal nothing now and can be removed (keep a copy for older backups)`,
    };
  }
  return undefined;
}
