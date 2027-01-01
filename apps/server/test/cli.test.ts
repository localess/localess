import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { runCli } from '../src/cli/commands.js';
import { createSecretBox, keyIdOf, sealedKeyId } from '../src/infra/secrets/secret-box.js';
import { createTestDatabase, MIGRATION_COUNT, TestDatabase } from './database.js';
import { fakeS3, s3Error } from './fake-s3.js';

describe('CLI', () => {
  let database: TestDatabase;
  let output: string[];

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterAll(() => database?.drop());

  const run = (argv: string[], env: Record<string, string> = {}, prompted = 'prompted-pass') => {
    output = [];
    return runCli(argv, {
      env: { DATABASE_URL: database.url, LOCALESS_LOG_LEVEL: 'error', ...env },
      out: line => output.push(line),
      promptPassword: async () => prompted,
    });
  };

  const query = async (sql: string) => {
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    try {
      return (await client.query(sql)).rows;
    } finally {
      await client.end();
    }
  };

  it('db:migrate brings an empty database up to date', async () => {
    expect(await run(['db:migrate'])).toBe(0);
    expect(await query(`select count(*)::int as n from drizzle.__drizzle_migrations`)).toEqual([{ n: MIGRATION_COUNT }]);
  });

  it('accepts a leading -- (pnpm forwards it to the script)', async () => {
    expect(await run(['--', 'db:migrate'])).toBe(0);
    expect(output).toEqual(['Database schema is up to date.']);
  });

  it('admin:create takes the password from LOCALESS_ADMIN_PASSWORD', async () => {
    expect(await run(['admin:create', '--email', 'root@example.com', '--name', 'Root'], { LOCALESS_ADMIN_PASSWORD: 'env-pass' })).toBe(0);
    expect(output.join('\n')).toMatch(/Created admin root@example.com/);
    expect(await query(`select email, role, display_name from users`)).toEqual([
      { email: 'root@example.com', role: 'admin', display_name: 'Root' },
    ]);
    expect(await query(`select name from spaces`)).toEqual([{ name: 'Hello World' }]);
    // A password from the environment must be replaced at first sign-in.
    expect(await query(`select password_change_required as required from user_credentials`)).toEqual([{ required: true }]);
  });

  it('admin:create prompts for the password when the env var is unset, and refuses duplicates', async () => {
    expect(await run(['admin:create', '--email', 'second@example.com'])).toBe(0);
    expect(
      await query(`select hash_algo from user_credentials uc join users u on u.id = uc.user_id where u.email = 'second@example.com'`),
    ).toEqual([{ hash_algo: 'argon2id' }]);
    // A prompted password was typed by the one who signs in with it.
    expect(
      await query(
        `select password_change_required as required from user_credentials uc join users u on u.id = uc.user_id where u.email = 'second@example.com'`,
      ),
    ).toEqual([{ required: false }]);
    await expect(run(['admin:create', '--email', 'second@example.com'])).rejects.toThrow(/already exists/);
  });

  it('admin:create refuses a name longer than a user may have, and creates nobody', async () => {
    const argv = ['admin:create', '--email', 'long@example.com', '--name'];
    await expect(run([...argv, 'n'.repeat(101)], { LOCALESS_ADMIN_PASSWORD: 'env-pass' })).rejects.toThrow(/at most 100 characters/);
    // Not "already exists": the refused one left nothing behind.
    expect(await run([...argv, 'n'.repeat(100)], { LOCALESS_ADMIN_PASSWORD: 'env-pass' })).toBe(0);
  });

  it('admin:create ignores LOCALESS_ADMIN_EMAIL so the boot hook cannot race it', async () => {
    expect(
      await run(['admin:create', '--email', 'third@example.com'], {
        LOCALESS_ADMIN_EMAIL: 'third@example.com',
        LOCALESS_ADMIN_PASSWORD: 'env-pass',
      }),
    ).toBe(0);
  });

  it('prints usage for missing arguments and unknown commands', async () => {
    expect(await run(['admin:create'])).toBe(2);
    expect(output.join('\n')).toMatch(/Usage/);
    expect(await run(['nope'])).toBe(2);
    // Spaces are imported from Firebase in the admin UI now (Admin → Spaces → Import from Firebase).
    expect(await run(['import:firebase', '--project', 'demo'])).toBe(2);
    expect(output.join('\n')).not.toMatch(/import:firebase/);
    expect(await run([])).toBe(0);
  });
});

describe('check', () => {
  it('fails without an admin, passes once there is one', async () => {
    const database = await createTestDatabase();
    const storageDir = await mkdtemp(join(tmpdir(), 'localess-check-'));
    const output: string[] = [];
    const run = (argv: string[], env: Record<string, string> = {}) => {
      output.length = 0;
      return runCli(argv, {
        env: { DATABASE_URL: database.url, LOCALESS_STORAGE_DIR: storageDir, LOCALESS_LOG_LEVEL: 'error', ...env },
        out: line => output.push(line),
        promptPassword: async () => '',
      });
    };
    try {
      expect(await run(['check'])).toBe(1);
      expect(output.join('\n')).toMatch(/✗ admin user: none/);
      expect(await run(['admin:create', '--email', 'root@example.com'], { LOCALESS_ADMIN_PASSWORD: 'root-pass' })).toBe(0);
      expect(await run(['check'])).toBe(0);
      const text = output.join('\n');
      expect(text).toMatch(/✓ admin user: 1 admin/);
      expect(text).toContain(`✓ storage: writable (the folder ${storageDir})`);
      expect(await readdir(storageDir)).toEqual([]);
      expect(text).toMatch(/! password reset email: no SMTP/);
    } finally {
      await database.drop();
      await rm(storageDir, { recursive: true, force: true });
    }
  });
});

describe('check: a bucket', () => {
  it('names the bucket and says which right is missing', async () => {
    const database = await createTestDatabase();
    const bucket = await fakeS3('files');
    vi.stubEnv('AWS_ENDPOINT_URL_S3', bucket.url);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'key');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'secret');
    const check = async () => {
      const output: string[] = [];
      await runCli(['check'], {
        env: { DATABASE_URL: database.url, LOCALESS_STORAGE_URL: 's3://files?region=eu-central-1' },
        out: line => output.push(line),
        promptPassword: async () => '',
      });
      return output.find(it => it.includes('storage:'));
    };
    try {
      expect(await check()).toContain('✓ storage: writable (AWS S3 bucket files)');
      expect(bucket.objects.size).toBe(0);
      const denied = s3Error(403, 'AccessDenied', 'Access Denied');
      bucket.fail = request => (request.url?.includes('list-type') ? { status: 403, body: String(denied.body) } : undefined);
      expect(await check()).toContain('✗ storage: not usable (AWS S3 bucket files): listing and deleting failed: Access Denied');
    } finally {
      vi.unstubAllEnvs();
      await bucket.close();
      await database.drop();
    }
  });
});

describe('check: integrations', () => {
  it('reports each integration and where its key comes from, and the secret key to back up', async () => {
    const database = await createTestDatabase();
    const dataDir = await mkdtemp(join(tmpdir(), 'localess-check-data-'));
    const output: string[] = [];
    const run = (argv: string[], env: Record<string, string> = {}) => {
      output.length = 0;
      return runCli(argv, {
        env: { DATABASE_URL: database.url, LOCALESS_DATA_DIR: dataDir, LOCALESS_LOG_LEVEL: 'error', ...env },
        out: line => output.push(line),
        promptPassword: async () => '',
      });
    };
    try {
      await run(['check'], { DEEPL_API_KEY: 'env-key' });
      let text = output.join('\n');
      expect(text).toMatch(/✓ DeepL: env \(DEEPL_API_KEY\)/);
      expect(text).toMatch(/! Unsplash: off/);
      expect(text).toMatch(/✓ secret key: not needed yet/);

      // An integration saved in the UI, not verified, sealed with the generated secret.key.
      const box = await createSecretBox({ secretKey: undefined, dataDir });
      const client = new pg.Client({ connectionString: database.url });
      await client.connect();
      await client.query(
        `insert into integration_settings (id, enabled, secrets, hints, status) values ('unsplash', true, $1, '{}', 'unverified')`,
        [box.seal(JSON.stringify({ apiKey: 'k' }), 'unsplash')],
      );
      await client.end();
      await run(['check']);
      text = output.join('\n');
      expect(text).toMatch(/! Unsplash: UI \(not verified\)/);
      expect(text).toMatch(/! secret key: .*secret\.key.*back it up/);

      await run(['check'], { LOCALESS_SECRET_KEY: 'another-secret-key-another-secret-key' });
      expect(output.join('\n')).toMatch(/! Unsplash: key unreadable/);
    } finally {
      await database.drop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe('secret key rotation', () => {
  it('rotates secret.key, reports what is left on the old key, and reseals it', async () => {
    const database = await createTestDatabase();
    const dataDir = await mkdtemp(join(tmpdir(), 'localess-rotate-data-'));
    const output: string[] = [];
    const run = (argv: string[], env: Record<string, string> = {}) => {
      output.length = 0;
      return runCli(argv, {
        env: { DATABASE_URL: database.url, LOCALESS_DATA_DIR: dataDir, LOCALESS_LOG_LEVEL: 'error', ...env },
        out: line => output.push(line),
        promptPassword: async () => '',
      });
    };
    const client = new pg.Client({ connectionString: database.url });
    const stored = async () =>
      (
        await client.query<{ secrets: string; updated_at: Date }>(
          `select secrets, updated_at from integration_settings where id = 'unsplash'`,
        )
      ).rows[0];
    try {
      await run(['db:migrate']);
      await client.connect();
      const old = await createSecretBox({ secretKey: undefined, dataDir });
      await client.query(
        `insert into integration_settings (id, enabled, secrets, hints, status, updated_at) values ('unsplash', true, $1, '{}', 'verified', '2026-01-01T00:00:00Z')`,
        [old.seal(JSON.stringify({ apiKey: 'k' }), 'unsplash')],
      );
      await run(['check']);
      expect(output.join('\n')).not.toMatch(/secret key rotation/);

      expect(await run(['secret:rotate'])).toBe(0);
      const file = (await readFile(join(dataDir, 'secret.key'), 'utf8')).trim().split('\n');
      expect(file).toHaveLength(2);
      const current = keyIdOf(file[0]);
      expect(output.join('\n')).toContain(`Key ${current} is now the current one`);

      await run(['check']);
      let text = output.join('\n');
      expect(text).toMatch(/✓ Unsplash: UI/);
      expect(text).toContain(
        `! secret key rotation: values still sealed with previous keys ${old.currentKeyId} (1): restart, or run \`secret:reseal\``,
      );

      expect(await run(['secret:reseal'])).toBe(0);
      expect(output).toEqual([`Sealed 1 value(s) again with key ${current}; 0 already were.`]);
      const row = await stored();
      expect(sealedKeyId(row.secrets)).toBe(current);
      // Not an edit by an admin.
      expect(row.updated_at.toISOString()).toBe('2026-01-01T00:00:00.000Z');
      const after = await createSecretBox({ secretKey: undefined, dataDir });
      expect(JSON.parse(after.open(row.secrets, 'unsplash'))).toEqual({ apiKey: 'k' });

      await run(['check']);
      text = output.join('\n');
      expect(text).toMatch(/✓ Unsplash: UI/);
      expect(text).toMatch(
        new RegExp(
          `✓ secret key rotation: every value is on the current key ${current}; previous keys ${old.currentKeyId} seal nothing now`,
        ),
      );

      // Idempotent.
      expect(await run(['secret:reseal'])).toBe(0);
      expect(output).toEqual([`Sealed 0 value(s) again with key ${current}; 1 already were.`]);

      // The key that sealed it removed before the reseal: reported, left as it is.
      await client.query(`update integration_settings set secrets = $1 where id = 'unsplash'`, [old.seal('{}', 'unsplash')]);
      await writeFile(join(dataDir, 'secret.key'), `${file[0]}\n`);
      await run(['check']);
      expect(output.join('\n')).toContain(
        `! secret key rotation: values sealed with keys this server doesn't have: ${old.currentKeyId} (1)`,
      );
      expect(await run(['secret:reseal'])).toBe(1);
      expect(output.join('\n')).toMatch(/Can't open integration unsplash \(left as it is\)/);
      // …until the old key is given back as a previous one.
      expect(await run(['secret:reseal'], { LOCALESS_SECRET_KEY_PREVIOUS: file[1] })).toBe(0);
      expect(sealedKeyId((await stored()).secrets)).toBe(current);
    } finally {
      await client.end().catch(() => undefined);
      await database.drop();
      await rm(dataDir, { recursive: true, force: true });
    }
  });

  it('prints the steps instead of rotating when LOCALESS_SECRET_KEY is set, and needs a key to reseal', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'localess-rotate-env-'));
    const output: string[] = [];
    const run = (argv: string[], env: Record<string, string>) =>
      runCli(argv, { env: { LOCALESS_DATA_DIR: dataDir, ...env }, out: line => output.push(line), promptPassword: async () => '' });
    try {
      expect(await run(['secret:rotate'], { LOCALESS_SECRET_KEY: 'k'.repeat(32) })).toBe(2);
      expect(output.join('\n')).toMatch(/LOCALESS_SECRET_KEY_PREVIOUS/);
      output.length = 0;
      // No secret.key yet: nothing was ever sealed.
      expect(await run(['secret:rotate'], {})).toBe(1);
      expect(output.join('\n')).toMatch(/Can't rotate .*secret\.key/);
      output.length = 0;
      expect(await run(['secret:reseal'], {})).toBe(1);
      expect(output.join('\n')).toMatch(/LOCALESS_SECRET_KEY/);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
