import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { searchText } from '@localess/shared';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, MIGRATION_COUNT, TestDatabase } from '../../../test/database.js';
import { databaseEncodingProblem, migrateDatabase, MIGRATIONS_FOLDER, postgresVersion, postgresVersionProblem } from './migrate.js';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';

const EXPECTED_TABLES = [
  'app_settings',
  'assets',
  'background_jobs',
  'content_link_snapshots',
  'content_snapshots',
  'content_versions',
  'contents',
  'firebase_imports',
  'integration_settings',
  'locales',
  'password_reset_tokens',
  'schemas',
  'sessions',
  'space_environments',
  'space_locales',
  'space_members',
  'spaces',
  'storage_deletions',
  'temporary_tokens',
  'tokens',
  'translation_snapshots',
  'translations',
  'user_credentials',
  'users',
  'webhook_logs',
  'webhooks',
];

describe('migrateDatabase', () => {
  let db: TestDatabase;
  let pool: pg.Pool;

  beforeEach(async () => {
    db = await createTestDatabase();
    pool = new pg.Pool({ connectionString: db.url });
  });

  afterEach(async () => {
    await pool.end();
    await db.drop();
  });

  const tables = async (): Promise<string[]> =>
    (
      await pool.query<{ table_name: string }>(`select table_name from information_schema.tables where table_schema = 'public' order by 1`)
    ).rows.map(r => r.table_name);

  /** The database as an older release left it: only its first `count` migrations. */
  async function migrateTo(count: number): Promise<void> {
    const old = mkdtempSync(join(tmpdir(), 'migrations-old-'));
    try {
      cpSync(MIGRATIONS_FOLDER, old, { recursive: true });
      const path = join(old, 'meta/_journal.json');
      const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: unknown[] };
      writeFileSync(path, JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }));
      await migrateDatabase(pool, old);
    } finally {
      rmSync(old, { recursive: true, force: true });
    }
  }

  it('creates every table on an empty database', async () => {
    await migrateDatabase(pool);
    expect(await tables()).toEqual(EXPECTED_TABLES);
  });

  it('is a no-op when the schema is already up to date', async () => {
    await migrateDatabase(pool);
    const applied = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    await migrateDatabase(pool);
    const again = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    expect(again.rows[0].n).toBe(applied.rows[0].n);
    expect(await tables()).toEqual(EXPECTED_TABLES);
  });

  it('serialises concurrent boots with an advisory lock', async () => {
    const other = new pg.Pool({ connectionString: db.url });
    try {
      await Promise.all([migrateDatabase(pool), migrateDatabase(other), migrateDatabase(pool)]);
    } finally {
      await other.end();
    }
    expect(await tables()).toEqual(EXPECTED_TABLES);
    const applied = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    expect(applied.rows[0].n).toBe(MIGRATION_COUNT);
  });

  it('makes a translator of 5.1 a viewer, and leaves every other role as it is', async () => {
    await migrateTo(2);
    const roles = ['admin', 'developer', 'editor', 'translator', 'viewer', null];
    for (const [i, role] of roles.entries()) {
      await pool.query(`insert into users (id, email, role) values ($1, $2, $3)`, [
        `00000000-0000-7000-8000-00000000000${i}`,
        `${i}@example.com`,
        role,
      ]);
    }

    await migrateDatabase(pool);

    const { rows } = await pool.query<{ role: string | null }>('select role from users order by email');
    expect(rows.map(it => it.role)).toEqual(['admin', 'developer', 'editor', 'viewer', 'viewer', null]);
    await expect(pool.query(`update users set role = 'translator'`)).rejects.toThrow(/users_role_check/);
  });

  it('drops the tasks of 5.2 with their logs and queues the files of its exports and imports for deletion', async () => {
    await migrateTo(3);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    const task = (n: number) => `00000000-0000-7000-8000-0000000000e${n}`;
    const old: [kind: string, status: string][] = [
      ['schema_export', 'finished'],
      ['schema_import', 'error'],
      ['translation_export', 'in_progress'],
      ['translation_import', 'queued'],
      ['asset_regen_metadata', 'finished'],
      ['translation_translate', 'finished'],
    ];
    for (const [i, [kind, status]] of old.entries()) {
      await pool.query(`insert into tasks (id, space_id, kind, status) values ($1, $2, $3, $4)`, [task(i), A, kind, status]);
      await pool.query(`insert into task_logs (id, task_id, level, message) values ($1, $2, 'info', 'started')`, [
        `00000000-0000-7000-8000-0000000000f${i}`,
        task(i),
      ]);
    }

    await migrateDatabase(pool);

    expect(await tables()).toEqual(EXPECTED_TABLES);
    const { rows } = await pool.query('select prefix, space_id, not_before <= now() as due from storage_deletions order by prefix');
    expect(rows).toEqual([0, 1, 2, 3].map(n => ({ prefix: `spaces/${A}/tasks/${task(n)}/`, space_id: A, due: true })));
  });

  it('marks the metadata of 5.2 as read by version 1, but for assets from Firebase and those without any', async () => {
    await migrateTo(3);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    const old: [name: string, type: string, legacyId: string | null, metadata: object | null][] = [
      ['photo', 'image/png', null, { type: 'image', width: 1, height: 1 }],
      ['clip', 'video/mp4', null, { type: 'video', duration: 3 }],
      ['imported', 'image/png', 'fire-1', { type: 'image', width: 1, height: 1 }],
      ['unread', 'image/png', null, null],
      ['terms', 'application/pdf', null, null],
    ];
    for (const [i, [name, type, legacyId, metadata]] of old.entries()) {
      await pool.query(
        `insert into assets (id, space_id, legacy_id, kind, name, original_name, type, metadata) values ($1, $2, $3, 'file', $4, $4, $5, $6)`,
        [`00000000-0000-7000-8000-0000000000a${i}`, A, legacyId, name, type, metadata],
      );
    }

    await migrateDatabase(pool);

    const { rows } = await pool.query<{ name: string; v: number | null }>('select name, metadata_version as v from assets order by id');
    expect(rows.map(it => [it.name, it.v])).toEqual([
      ['photo', 1],
      ['clip', 1],
      ['imported', null],
      ['unread', null],
      ['terms', null],
    ]);
  });

  it('gives every space of 5.2 a content version for its drafts and one for its published documents', async () => {
    await migrateTo(3);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en'), ($2, 'T', 'en')`, [A, B]);

    await migrateDatabase(pool);

    const { rows } = await pool.query(
      `select space_id, version, changed_at > now() - interval '1 minute' as fresh from content_versions order by space_id, version`,
    );
    expect(rows).toEqual([A, B].flatMap(id => ['draft', 'published'].map(version => ({ space_id: id, version, fresh: true }))));
  });

  it('rewrites the preview URLs of 5.3 that open the same page with {locale} and {slug}, and leaves the others', async () => {
    await migrateTo(4);
    const urls = {
      // The same page.
      'https://site.com/': 'https://site.com/',
      'https://site.com/{fullSlug}?lang={locale}': 'https://site.com/{slug}?lang={locale}',
      'https://{locale}.site.com/{parentSlug}/{slug}': 'https://{locale}.site.com/{slug}',
      'https://site.com/{locale/}{fullSlug}': 'https://site.com/',
      'https://site.com/{locale/}{parentSlug}/{slug}': 'https://site.com/',
      // Nothing opens the same page: the locale left out for the default one, with something after the slug.
      'https://site.com/{locale/}{fullSlug}?token=t': 'https://site.com/{locale/}{slug}?token=t',
      'https://{locale}.site.com/{locale/}{fullSlug}': 'https://{locale}.site.com/{locale/}{slug}',
      'https://site.com/blog/{slug}': 'https://site.com/blog/{slug}',
      'https://site.com/{parentSlug}?id={documentId}': 'https://site.com/{parentSlug}?id={documentId}',
    };
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    for (const [position, url] of Object.keys(urls).entries()) {
      await pool.query(`insert into space_environments (id, space_id, name, url, position) values (gen_random_uuid(), $1, 'E', $2, $3)`, [
        A,
        url,
        position,
      ]);
    }

    await migrateDatabase(pool);

    const { rows } = await pool.query<{ url: string }>(`select url from space_environments order by position`);
    expect(rows.map(it => it.url)).toEqual(Object.values(urls));
  });

  it("takes the spaces around a schema's and its fields' display names away, and leaves the rest as it is", async () => {
    await migrateTo(4);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    // Every character that JavaScript trims, which is what a save refuses.
    const spaces = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(it => it.trim() === '');
    const around = (text: string) => `${spaces.join('')}${text}${spaces.join('')}`;
    const fields = [
      { name: 'title', kind: 'text', displayName: around('The  title'), description: ' kept ' },
      { name: 'plain', kind: 'text', displayName: 'Plain' },
      { name: 'unnamed', kind: 'text' },
    ];
    const old: [name: string, displayName: string | null, fields: object[] | null][] = [
      ['page', around('My page'), fields],
      ['empty', null, []],
      ['enum', 'Colors', null],
    ];
    for (const [name, displayName, its] of old) {
      await pool.query(
        `insert into schemas (id, space_id, name, type, display_name, fields) values (gen_random_uuid(), $1, $2, 'node', $3, $4)`,
        [A, name, displayName, its && JSON.stringify(its)],
      );
    }

    await migrateDatabase(pool);

    const { rows } = await pool.query(`select name, display_name, fields from schemas order by name`);
    expect(rows).toEqual([
      { name: 'empty', display_name: null, fields: [] },
      { name: 'enum', display_name: 'Colors', fields: null },
      { name: 'page', display_name: 'My page', fields: [{ ...fields[0], displayName: 'The  title' }, fields[1], fields[2]] },
    ]);
  });

  it('a space role is any but admin, one per user and space', async () => {
    await migrateDatabase(pool);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    await pool.query(`insert into users (id, email) values ($1, 'user@example.com')`, [B]);
    const add = (role: string) => pool.query(`insert into space_members (space_id, user_id, role) values ($1, $2, $3)`, [A, B, role]);
    await expect(add('admin')).rejects.toThrow(/space_members_role_check/);
    await add('space_admin');
    await expect(add('viewer')).rejects.toThrow(/duplicate key/);
  });

  it('seeds the locales', async () => {
    await migrateDatabase(pool);
    const { rows } = await pool.query(`select id, name from locales where id in ('en', 'de') order by id`);
    expect(rows).toEqual([
      { id: 'de', name: 'German' },
      { id: 'en', name: 'English' },
    ]);
  });

  it('seeds every locale with its name as search compares it', async () => {
    await migrateDatabase(pool);
    const { rows } = await pool.query<{ id: string; name: string; search_name: string }>('select id, name, search_name from locales');
    // A migration that adds or renames a locale writes search_name too: searchText(name), as the web's filters compare.
    const wrong = rows.filter(it => it.search_name !== searchText(it.name));
    expect(wrong).toEqual([]);
    expect(rows.find(it => it.id === 'mi')).toEqual({ id: 'mi', name: 'Māori', search_name: 'maori' });
  });

  it('refuses locales that are not in the locales table', async () => {
    await migrateDatabase(pool);
    await expect(pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'xx-unknown')`, [A])).rejects.toThrow(
      /foreign key/,
    );
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    await expect(pool.query(`insert into space_locales (space_id, locale_id, position) values ($1, 'xx-unknown', 0)`, [A])).rejects.toThrow(
      /foreign key/,
    );
  });

  it('rejects a space id that is not a UUID', async () => {
    await migrateDatabase(pool);
    await expect(pool.query(`insert into spaces (id, name, default_locale_id) values ('s1', 'S', 'en')`)).rejects.toThrow(
      /invalid input syntax for type uuid/,
    );
  });

  it('scopes content and asset ids to their space', async () => {
    await migrateDatabase(pool);
    for (const id of [A, B]) {
      await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [id]);
      // Same content and asset id in two spaces, as an export of one imported into the other produces.
      await pool.query(
        `insert into contents (id, space_id, kind, name, slug) values ('00000000-0000-7000-8000-0000000000c1', $1, 'document', 'Home', 'home')`,
        [id],
      );
      await pool.query(
        `insert into assets (id, space_id, kind, name, original_name) values ('00000000-0000-7000-8000-0000000000a1', $1, 'file', 'logo', 'logo.png')`,
        [id],
      );
      await pool.query(
        `insert into content_snapshots (space_id, content_id, version, locale, data, built_at) values ($1, '00000000-0000-7000-8000-0000000000c1', 'published', 'en', '{}', now())`,
        [id],
      );
    }
    await expect(
      pool.query(
        `insert into content_snapshots (space_id, content_id, version, locale, data, built_at) values ($1, '00000000-0000-7000-8000-00000000dead', 'published', 'en', '{}', now())`,
        [A],
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('creates a webhook disabled unless told otherwise', async () => {
    await migrateDatabase(pool);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    const { rows } = await pool.query(
      `insert into webhooks (id, space_id, name, url, events) values ('00000000-0000-7000-8000-0000000000f1', $1, 'Site', 'https://example.com', '{}') returning enabled`,
      [A],
    );
    expect(rows[0].enabled).toBe(false);
  });

  it('cascades space deletion to its children', async () => {
    await migrateDatabase(pool);
    await pool.query(`insert into spaces (id, name, default_locale_id) values ($1, 'S', 'en')`, [A]);
    await pool.query(`insert into space_locales (space_id, locale_id, position) values ($1, 'en', 0)`, [A]);
    await pool.query(
      `insert into contents (id, space_id, kind, name, slug) values ('00000000-0000-7000-8000-0000000000c1', $1, 'document', 'Home', 'home')`,
      [A],
    );
    await pool.query(
      `insert into content_snapshots (space_id, content_id, version, locale, data, built_at) values ($1, '00000000-0000-7000-8000-0000000000c1', 'published', 'en', '{}', now())`,
      [A],
    );

    await pool.query(`delete from spaces where id = $1`, [A]);

    for (const table of ['space_locales', 'contents', 'content_snapshots']) {
      const { rows } = await pool.query(`select count(*)::int as n from ${table}`);
      expect(rows[0].n, table).toBe(0);
    }
  });
});

describe('the Postgres version', () => {
  it('accepts Postgres 18 and later', () => {
    expect(postgresVersionProblem(180000, '18.0')).toBeUndefined();
    expect(postgresVersionProblem(180004, '18.4')).toBeUndefined();
    expect(postgresVersionProblem(190001, '19.1')).toBeUndefined();
  });

  it('refuses anything older, naming the version found', () => {
    expect(postgresVersionProblem(170006, '17.6')).toMatch(/needs Postgres 18 or later; the server at DATABASE_URL runs 17\.6/);
    expect(postgresVersionProblem(150013, '15.13')).toMatch(/runs 15\.13/);
  });

  it('stops the boot before the migration lock is taken', async () => {
    const queries: string[] = [];
    const client = {
      query: (text: string) => {
        queries.push(text);
        return Promise.resolve({ rows: [{ num: '160004', version: '16.4 (Debian 16.4-1.pgdg120+1)', encoding: 'UTF8' }] });
      },
      release: () => undefined,
    };
    const pool = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
    await expect(migrateDatabase(pool)).rejects.toThrow(/needs Postgres 18 or later; the server at DATABASE_URL runs 16\.4\./);
    expect(queries).toHaveLength(1);
    expect(queries.join()).not.toMatch(/advisory/);
  });
});

describe('the database encoding', () => {
  it('accepts UTF8 only, telling how to recreate the database', () => {
    expect(databaseEncodingProblem('UTF8')).toBeUndefined();
    expect(databaseEncodingProblem('WIN1252')).toMatch(/needs a database in the UTF8 encoding; this one uses WIN1252\. Create it again/);
    expect(databaseEncodingProblem('SQL_ASCII')).toMatch(/uses SQL_ASCII.*delete its folder/);
  });

  it('stops the boot before the migration lock is taken', async () => {
    const queries: string[] = [];
    const client = {
      query: (text: string) => {
        queries.push(text);
        return Promise.resolve({ rows: [{ num: '180004', version: '18.4', encoding: 'WIN1252' }] });
      },
      release: () => undefined,
    };
    const pool = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
    await expect(migrateDatabase(pool)).rejects.toThrow(/uses WIN1252/);
    expect(queries).toHaveLength(1);
  });

  it('is UTF8 in the test cluster, which keeps text of every script', async () => {
    const db = await createTestDatabase();
    const pool = new pg.Pool({ connectionString: db.url });
    try {
      const client = await pool.connect();
      try {
        expect((await postgresVersion(client)).encoding).toBe('UTF8');
        const { rows } = await client.query<{ text: string; lower: string }>('select $1::text as text, lower($1) as lower', [
          'Māori 日本語 Русский',
        ]);
        expect(rows[0]).toEqual({ text: 'Māori 日本語 Русский', lower: 'māori 日本語 русский' });
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
      await db.drop();
    }
  });
});
