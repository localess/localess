import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { Logger } from '@nestjs/common';
import exitHook from 'async-exit-hook';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

export interface EmbeddedPostgresHandle {
  connectionString: string;
  stop(): Promise<void>;
}

/** The signals embedded-postgres stops its clusters on (through async-exit-hook), as Nest's `enableShutdownHooks` does. */
export const SHUTDOWN_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/**
 * Leaves the shutdown signals to Nest. Importing embedded-postgres registers its own handler (async-exit-hook), which on
 * SIGTERM stops Postgres at once, in parallel with Nest's shutdown, then calls `process.exit()` as soon as Postgres is
 * down: open connections were killed mid-shutdown (an ERROR dump in the log on every `docker stop`), and tasks, webhook
 * deliveries or a mail still finishing could lose the database or the process. Without it, the cluster is stopped by
 * `DatabaseModule`, after everything else (a global module: its shutdown hook runs last).
 *
 * The server only (`createApp`): the CLI closes its own context, and Ctrl+C there should still stop a cluster it started.
 */
export function releaseShutdownSignals(): void {
  // Once: unhooking an event that is no longer hooked throws (a second app in the same process, tests).
  const hooked = exitHook.hookedEvents();
  for (const signal of SHUTDOWN_SIGNALS) if (hooked.includes(signal)) exitHook.unhookEvent(signal);
}

const USER = 'localess';
// Only reachable on 127.0.0.1, see `listen_addresses` below.
const PASSWORD = 'localess';
const DATABASE = 'localess';

/**
 * UTF-8 on every platform. Left to itself initdb takes the system's encoding, WIN1252 on a Windows machine, which can't
 * store `Māori` nor any Chinese, Arabic or Cyrillic text (`migrateDatabase` refuses such a database). The builtin
 * `C.UTF-8` locale (Postgres 17+) needs nothing from the system and still lower-cases every script, for `ILIKE`.
 */
export const INITDB_FLAGS = ['--encoding=UTF8', '--locale=C', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'];

/**
 * Starts (and on first run initialises) a Postgres cluster in `dataDir`.
 * Used when no DATABASE_URL is configured: local development and single-box installs.
 *
 * When the cluster is already running — the CLI next to a live server — it attaches to it
 * instead, and leaves it running on stop.
 *
 * `postgresFlags` are added to the server's command line (the tests raise `max_connections`).
 */
export async function startEmbeddedPostgres(dataDir: string, port: number, postgresFlags: string[] = []): Promise<EmbeddedPostgresHandle> {
  const logger = new Logger('EmbeddedPostgres');
  const connectionString = `postgres://${USER}:${PASSWORD}@127.0.0.1:${port}/${DATABASE}`;

  if (existsSync(join(dataDir, 'postmaster.pid')) && (await isReachable(connectionString))) {
    logger.log(`Attached to the cluster already running on 127.0.0.1:${port}`);
    return { connectionString, stop: async () => undefined };
  }

  const cluster = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user: USER,
    password: PASSWORD,
    persistent: true,
    initdbFlags: INITDB_FLAGS,
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', ...postgresFlags],
    onLog: message => logger.debug(message.trim()),
    onError: error => logger.error(error),
  });

  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    logger.log(`Initialising cluster in ${dataDir}`);
    // On a first start the secret key is written into the same folder at this moment. initdb ends with "File exists" when
    // someone makes a folder it is about to make itself, so only `dataDir` is left to it.
    await mkdir(dirname(dataDir), { recursive: true });
    await cluster.initialise();
  }
  await cluster.start();

  const client = cluster.getPgClient('postgres', '127.0.0.1');
  await client.connect();
  try {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [DATABASE]);
    if (!rowCount) {
      await client.query(`create database "${DATABASE}"`);
    }
  } finally {
    await client.end();
  }
  logger.log(`Listening on 127.0.0.1:${port}`);

  return { connectionString, stop: () => cluster.stop() };
}

async function isReachable(connectionString: string): Promise<boolean> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}
