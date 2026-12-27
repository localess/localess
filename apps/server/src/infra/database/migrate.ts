import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool, PoolClient } from 'pg';

export const MIGRATIONS_FOLDER = join(import.meta.dirname, '../../../drizzle');

// Arbitrary constant shared by every Localess instance, so concurrent boots migrate one at a time.
const MIGRATION_LOCK_ID = 7_210_431;

/**
 * The oldest Postgres Localess runs on: the one it ships (embedded, Compose) and tests (CI), so nothing older is
 * promised. Raising it later would strand installs; lowering it is always possible.
 */
export const MIN_POSTGRES_VERSION = 18;

/** Why Localess refuses this server (`server_version_num`, e.g. 180004, and `server_version`), or undefined. */
export function postgresVersionProblem(versionNum: number, version: string): string | undefined {
  if (versionNum >= MIN_POSTGRES_VERSION * 10_000) return undefined;
  return (
    `Localess needs Postgres ${MIN_POSTGRES_VERSION} or later; the server at DATABASE_URL runs ${version}. ` +
    'Upgrade it, or unset DATABASE_URL to use the embedded Postgres.'
  );
}

/**
 * Why Localess refuses this database's encoding (`server_encoding`), or undefined. Spaces hold text in every script, and
 * the locale names carry diacritics (`Māori`): anything but UTF-8 fails on them, mid-migration or mid-edit.
 */
export function databaseEncodingProblem(encoding: string): string | undefined {
  if (encoding === 'UTF8') return undefined;
  return (
    `Localess needs a database in the UTF8 encoding; this one uses ${encoding}. Create it again with ` +
    "`CREATE DATABASE ... ENCODING 'UTF8' TEMPLATE template0`. For the embedded Postgres, delete its folder (pgdata in " +
    'LOCALESS_DATA_DIR, .data by default): it is created again in UTF8, empty.'
  );
}

/**
 * The server's version, e.g. `18.4` (`server_version` can carry a distribution suffix such as `(Debian 18.4-1)`), and the
 * database's encoding.
 */
export async function postgresVersion(client: Pick<PoolClient, 'query'>): Promise<{ num: number; version: string; encoding: string }> {
  const { rows } = await client.query<{ num: string; version: string; encoding: string }>(
    `select current_setting('server_version_num') as num, current_setting('server_version') as version, ` +
      `current_setting('server_encoding') as encoding`,
  );
  return { num: Number(rows[0].num), version: rows[0].version.split(' ')[0], encoding: rows[0].encoding };
}

/**
 * Applies pending Drizzle migrations. Safe to call on every boot and from several instances at once. Refuses, before
 * touching anything, a Postgres older than {@link MIN_POSTGRES_VERSION} and a database not in UTF-8.
 */
export async function migrateDatabase(pool: Pool, migrationsFolder = MIGRATIONS_FOLDER): Promise<void> {
  const logger = new Logger('Migrations');
  const client = await pool.connect();
  try {
    const { num, version, encoding } = await postgresVersion(client);
    const problem = postgresVersionProblem(num, version) ?? databaseEncodingProblem(encoding);
    if (problem) throw new Error(problem);
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    try {
      await migrate(drizzle(client), { migrationsFolder });
      logger.log('Database schema is up to date');
    } finally {
      await client.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
    }
  } finally {
    client.release();
  }
}
