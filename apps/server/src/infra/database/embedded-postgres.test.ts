import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import exitHook from 'async-exit-hook';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { freePort } from '../../../test/free-port.js';
import { releaseShutdownSignals, SHUTDOWN_SIGNALS, startEmbeddedPostgres } from './embedded-postgres.js';

describe('startEmbeddedPostgres', () => {
  let dir: string | undefined;

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('initialises a cluster once and keeps data across restarts', async () => {
    dir = await mkdtemp(join(tmpdir(), 'localess-embedded-'));
    const dataDir = join(dir, 'pgdata');
    const port = await freePort();

    const first = await startEmbeddedPostgres(dataDir, port);
    const client = new pg.Client({ connectionString: first.connectionString });
    await client.connect();
    await client.query('create table marker (value text)');
    await client.query(`insert into marker values ('persisted')`);
    await client.end();
    await first.stop();

    const second = await startEmbeddedPostgres(dataDir, port);
    try {
      const again = new pg.Client({ connectionString: second.connectionString });
      await again.connect();
      const { rows } = await again.query('select value from marker');
      await again.end();
      expect(rows).toEqual([{ value: 'persisted' }]);
    } finally {
      await second.stop();
    }
  });

  it('makes the folder around the cluster before initdb does: another part of the server may make it at the same time', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'localess-embedded-'));
    const dataDir = join(parent, 'new', 'data', 'pgdata');
    let made: { around: boolean; own: boolean } | undefined;
    const initialise = vi.spyOn(EmbeddedPostgres.prototype, 'initialise').mockImplementation(() => {
      made = { around: existsSync(join(parent, 'new', 'data')), own: existsSync(dataDir) };
      return Promise.reject(new Error('far enough'));
    });
    try {
      await expect(startEmbeddedPostgres(dataDir, 1)).rejects.toThrow('far enough');
      // The cluster's own folder is initdb's: it sets who may read it.
      expect(made).toEqual({ around: true, own: false });
    } finally {
      initialise.mockRestore();
      await rm(parent, { recursive: true, force: true });
    }
  });

  it('attaches to a cluster that is already running and leaves it running', async () => {
    const attachDir = await mkdtemp(join(tmpdir(), 'localess-embedded-'));
    const dataDir = join(attachDir, 'pgdata');
    const port = await freePort();
    const owner = await startEmbeddedPostgres(dataDir, port);
    try {
      const attached = await startEmbeddedPostgres(dataDir, port);
      expect(attached.connectionString).toBe(owner.connectionString);
      await attached.stop();

      const client = new pg.Client({ connectionString: owner.connectionString });
      await client.connect();
      expect((await client.query('select 1 as ok')).rows).toEqual([{ ok: 1 }]);
      await client.end();
    } finally {
      await owner.stop();
      await rm(attachDir, { recursive: true, force: true });
    }
  });
});

describe('releaseShutdownSignals', () => {
  it('removes the signal handler embedded-postgres registered, so Nest alone shuts the server down', () => {
    // The same async-exit-hook instance as embedded-postgres': importing it hooked the signals here. If embedded-postgres
    // ever uses another version, this fails instead of the release doing nothing.
    expect(exitHook.hookedEvents()).toEqual(expect.arrayContaining([...SHUTDOWN_SIGNALS]));
    const before = SHUTDOWN_SIGNALS.map(signal => process.listenerCount(signal));

    releaseShutdownSignals();
    // A second app in the same process.
    releaseShutdownSignals();

    expect(SHUTDOWN_SIGNALS.map(signal => process.listenerCount(signal))).toEqual(before.map(count => count - 1));
    expect(exitHook.hookedEvents()).not.toEqual(expect.arrayContaining([...SHUTDOWN_SIGNALS]));
    // The rest stays: a CLI run that ends on its own still stops a cluster it started.
    expect(exitHook.hookedEvents()).toContain('beforeExit');
  });
});
