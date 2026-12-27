import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('uses an embedded Postgres in the data dir when DATABASE_URL is unset', () => {
    const config = loadConfig({ LOCALESS_DATA_DIR: '/var/localess' });
    expect(config.database).toEqual({ embedded: { dataDir: '/var/localess/pgdata', port: 5433 } });
    expect(config.port).toBe(3000);
  });

  it('defaults the data dir to .data in the repository root', () => {
    const root = resolve(import.meta.dirname, '../../../../..');
    expect(existsSync(resolve(root, 'pnpm-workspace.yaml'))).toBe(true);
    expect(loadConfig({}).dataDir).toBe(resolve(root, '.data'));
    expect(loadConfig({}).storage).toEqual({ type: 'local', dir: resolve(root, '.data/storage') });
  });

  it('uses DATABASE_URL when set', () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://u:p@db:5432/localess', PORT: '8080' });
    expect(config.database).toEqual({ url: 'postgres://u:p@db:5432/localess' });
    expect(config.port).toBe(8080);
  });

  it('speaks HTTP/1 unless LOCALESS_HTTP2 is true', () => {
    expect(loadConfig({}).http2).toBe(false);
    expect(loadConfig({ LOCALESS_HTTP2: 'true' }).http2).toBe(true);
    expect(() => loadConfig({ LOCALESS_HTTP2: 'yes' })).toThrow(/LOCALESS_HTTP2/);
  });

  it('defaults the static dir to the Angular build output and allows disabling it', () => {
    expect(loadConfig({}).staticDir).toBe(resolve(import.meta.dirname, '../../../../web/dist/browser'));
    expect(loadConfig({ LOCALESS_STATIC_DIR: '' }).staticDir).toBeUndefined();
  });

  it('turns the minimum log level into the list of enabled levels', () => {
    expect(loadConfig({}).logLevels).toEqual(['fatal', 'error', 'warn', 'log']);
    expect(loadConfig({ LOCALESS_LOG_LEVEL: 'error' }).logLevels).toEqual(['fatal', 'error']);
  });

  it('labels the instance only when named, in primary unless a color is given', () => {
    expect(loadConfig({}).instance).toBeUndefined();
    expect(loadConfig({ LOCALESS_INSTANCE_NAME: '  ' }).instance).toBeUndefined();
    expect(loadConfig({ LOCALESS_INSTANCE_NAME: 'Test' }).instance).toEqual({ name: 'Test', color: 'primary' });
    expect(loadConfig({ LOCALESS_INSTANCE_NAME: ' Production ', LOCALESS_INSTANCE_COLOR: 'destructive' }).instance).toEqual({
      name: 'Production',
      color: 'destructive',
    });
    expect(() => loadConfig({ LOCALESS_INSTANCE_NAME: 'Test', LOCALESS_INSTANCE_COLOR: 'neon' })).toThrow(/LOCALESS_INSTANCE_COLOR/);
  });

  it('keeps webhook logs 30 days unless configured, refusing a non-positive number', () => {
    expect(loadConfig({}).webhookLogDays).toBe(30);
    expect(loadConfig({ LOCALESS_WEBHOOK_LOG_DAYS: '7' }).webhookLogDays).toBe(7);
    expect(() => loadConfig({ LOCALESS_WEBHOOK_LOG_DAYS: '0' })).toThrow(/LOCALESS_WEBHOOK_LOG_DAYS/);
  });

  it('runs one task at a time per instance unless configured, refusing 0 and more than 16', () => {
    expect(loadConfig({}).taskConcurrency).toBe(1);
    expect(loadConfig({ LOCALESS_TASK_CONCURRENCY: '3' }).taskConcurrency).toBe(3);
    expect(() => loadConfig({ LOCALESS_TASK_CONCURRENCY: '0' })).toThrow(/LOCALESS_TASK_CONCURRENCY/);
    expect(() => loadConfig({ LOCALESS_TASK_CONCURRENCY: '17' })).toThrow(/LOCALESS_TASK_CONCURRENCY/);
  });

  it('turns test templates off unless LOCALESS_TEST_TEMPLATES=true', () => {
    expect(loadConfig({}).testTemplates).toBe(false);
    expect(loadConfig({ LOCALESS_TEST_TEMPLATES: 'true' }).testTemplates).toBe(true);
    expect(loadConfig({ LOCALESS_TEST_TEMPLATES: 'false' }).testTemplates).toBe(false);
    expect(() => loadConfig({ LOCALESS_TEST_TEMPLATES: 'yes' })).toThrow();
  });

  describe('storage', () => {
    const r2 = {
      LOCALESS_STORAGE_URL: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/files',
      LOCALESS_R2_ACCESS_KEY_ID: 'key',
      LOCALESS_R2_SECRET_ACCESS_KEY: 'secret',
    };

    it('is a folder without LOCALESS_STORAGE_URL; blank counts as unset', () => {
      expect(loadConfig({ LOCALESS_STORAGE_DIR: '/files' }).storage).toEqual({ type: 'local', dir: '/files' });
      expect(loadConfig({ LOCALESS_STORAGE_URL: '', LOCALESS_STORAGE_DIR: '/files' }).storage).toEqual({ type: 'local', dir: '/files' });
    });

    it('is the bucket of LOCALESS_STORAGE_URL, with the keys of R2', () => {
      expect(loadConfig({ LOCALESS_STORAGE_URL: 's3://files?region=eu-central-1', LOCALESS_STORAGE_DIR: '/files' }).storage).toEqual({
        type: 's3',
        bucket: 'files',
        region: 'eu-central-1',
      });
      expect(loadConfig({ LOCALESS_STORAGE_URL: 'gs://files' }).storage).toEqual({ type: 'gcs', bucket: 'files' });
      expect(loadConfig(r2).storage).toEqual({
        type: 'r2',
        bucket: 'files',
        endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
      });
    });

    it('refuses to start with a wrong URL, R2 without its keys, or a misspelled setting', () => {
      expect(() => loadConfig({ LOCALESS_STORAGE_URL: 'minio://files' })).toThrow(/LOCALESS_STORAGE_URL must be/);
      for (const name of ['LOCALESS_R2_ACCESS_KEY_ID', 'LOCALESS_R2_SECRET_ACCESS_KEY']) {
        expect(() => loadConfig({ ...r2, [name]: '' }), name).toThrow(new RegExp(`${name} is required`));
      }
      expect(() => loadConfig({ LOCALESS_STORAGE: 's3' })).toThrow(/Unknown setting LOCALESS_STORAGE: .*LOCALESS_STORAGE_URL/);
    });
  });

  it('rejects an invalid DATABASE_URL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'not a url' })).toThrow();
  });
});
