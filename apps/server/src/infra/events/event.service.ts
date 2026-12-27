import type { TaskProgress } from '@localess/shared';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import pg from 'pg';
import { Observable, Subject } from 'rxjs';

import { errorMessage } from '../../shared/utils/error-message.js';
import { DATABASE, type Database, PG_POOL } from '../database/database.module.js';

export const EVENTS_CHANNEL = 'localess_events';

/** The longest wait between two tries to listen again after the connection was lost. */
const RECONNECT_MAX_DELAY_MS = 30_000;

/**
 * A change the UI should react to (replaces Firestore realtime listeners). Deliberately tiny: Postgres
 * NOTIFY payloads are capped at 8 kB, and clients refetch what they display rather than trusting the event.
 */
export interface ChangeEvent {
  /** null for data outside spaces (users, settings, the space list itself). */
  spaceId: string | null;
  /** Table-like name: 'spaces', 'contents', 'schemas', 'translations', 'assets', 'tasks', 'tokens', 'webhooks', 'users', … */
  entity: string;
  id?: string;
  /** `progress`: a running task's live state (`progress`), not a change of its row: nothing to read again. */
  op: 'created' | 'updated' | 'deleted' | 'progress';
  /** A task's kind (`tasks` and `task_logs` events): who may hear about it depends on it. */
  kind?: string;
  progress?: TaskProgress;
}

/** The Drizzle database or one of its transactions. */
export interface SqlExecutor {
  execute(query: SQL): Promise<unknown>;
}

/**
 * Publishes and fans out change events through Postgres LISTEN/NOTIFY, so every instance sees every
 * change. `publish` inside a transaction is delivered on commit only — exactly the "after commit"
 * semantics the UI needs.
 */
@Injectable()
export class EventService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventService.name);
  private readonly events = new Subject<ChangeEvent>();
  private listener: { client: pg.PoolClient; release: (destroy?: boolean) => void } | undefined;
  private closing = false;
  private reconnectTimer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: pg.Pool,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.listen();
  }

  private async listen(): Promise<void> {
    const client = await this.pool.connect();
    // A connection must go back to the pool exactly once: pg-pool throws on a second release, and inside the
    // 'error' handler that throw would crash the process. On shutdown, Postgres closing the connection and
    // onModuleDestroy releasing it race each other.
    let released = false;
    const release = (destroy?: boolean) => {
      if (released) return;
      released = true;
      client.release(destroy);
    };
    client.on('notification', message => {
      if (message.channel !== EVENTS_CHANNEL || !message.payload) return;
      try {
        this.events.next(JSON.parse(message.payload) as ChangeEvent);
      } catch (error) {
        this.logger.warn(`Ignoring malformed event: ${errorMessage(error)}`);
      }
    });
    client.on('error', error => {
      if (this.listener?.client === client) this.listener = undefined;
      release(true);
      if (this.closing) return;
      this.logger.error(`Event listener connection lost: ${error.message}`);
      // Events published meanwhile are lost; clients recover on their next refetch.
      this.reconnect();
    });
    try {
      await client.query(`LISTEN ${EVENTS_CHANNEL}`);
    } catch (error) {
      release(true);
      throw error;
    }
    if (this.closing) {
      // The server began to stop while this connection was being made.
      release();
      return;
    }
    this.listener = { client, release };
  }

  /**
   * Listens again until it works: Postgres may take a while to come back (a restart, a failover). Without events this
   * instance would stop live updates, task wake-ups and token revocation until it restarts. Waits 1 s, 2 s, 4 s … up to
   * {@link RECONNECT_MAX_DELAY_MS} between tries.
   */
  private reconnect(attempt = 0): void {
    if (this.closing) return;
    const delay = Math.min(1000 * 2 ** attempt, RECONNECT_MAX_DELAY_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.listen().then(
        () => {
          if (!this.closing) this.logger.log('Event listener reconnected');
        },
        (error: unknown) => {
          this.logger.error(`Event listener could not reconnect: ${errorMessage(error)}; trying again`);
          this.reconnect(attempt + 1);
        },
      );
    }, delay);
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    clearTimeout(this.reconnectTimer);
    this.events.complete();
    const listener = this.listener;
    this.listener = undefined;
    if (listener) {
      await listener.client.query(`UNLISTEN ${EVENTS_CHANNEL}`).catch(() => undefined);
      listener.release();
    }
  }

  /** Queues `event`. Pass the transaction to deliver it only if (and when) the transaction commits. */
  async publish(event: ChangeEvent, executor: SqlExecutor = this.db): Promise<void> {
    await executor.execute(sql`select pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(event)})`);
  }

  /** Every event; the App API's two streams (`modules/events`) each pick theirs. */
  stream(): Observable<ChangeEvent> {
    return this.events.asObservable();
  }
}
