import { EventEmitter } from 'node:events';

import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '../database/database.module.js';
import { EventService } from './event.service.js';

/** A pooled client that, like pg-pool, throws when it is released twice. */
class FakeClient extends EventEmitter {
  releases = 0;
  query = vi.fn(async () => ({ rows: [] }));
  release = vi.fn(() => {
    this.releases++;
    if (this.releases > 1) throw new Error('Release called on client which has already been released to the pool.');
  });
}

function setup() {
  const clients: FakeClient[] = [];
  const pool = {
    connect: vi.fn(async () => {
      const client = new FakeClient();
      clients.push(client);
      return client;
    }),
  };
  const service = new EventService(pool as unknown as pg.Pool, {} as Database);
  return { service, clients, pool };
}

describe('EventService listener', () => {
  afterEach(() => vi.useRealTimers());

  // Postgres stopping on SIGTERM closes the connection while Nest's shutdown releases it.
  it('releases the connection once when the server stops and Postgres closes it', async () => {
    const { service, clients } = setup();
    await service.onModuleInit();

    await service.onModuleDestroy();
    expect(() => clients[0].emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();

    expect(clients[0].releases).toBe(1);
  });

  it('releases the connection once when Postgres closes it before the server stops', async () => {
    const { service, clients } = setup();
    await service.onModuleInit();

    clients[0].emit('error', new Error('terminating connection due to administrator command'));
    await service.onModuleDestroy();

    expect(clients[0].releases).toBe(1);
  });

  it('reconnects after losing the connection while running', async () => {
    vi.useFakeTimers();
    const { service, clients, pool } = setup();
    await service.onModuleInit();

    clients[0].emit('error', new Error('connection lost'));
    await vi.advanceTimersByTimeAsync(1000);

    expect(pool.connect).toHaveBeenCalledTimes(2);
    expect(clients[0].releases).toBe(1);
    expect(clients[1].query).toHaveBeenCalledWith('LISTEN localess_events');
    await service.onModuleDestroy();
    expect(clients[1].releases).toBe(1);
  });
});

describe('EventService reconnect', () => {
  afterEach(() => vi.useRealTimers());

  /** A pool whose connect fails `failures` times after the first connection, as while Postgres restarts. */
  function setupDown(failures: number) {
    const clients: FakeClient[] = [];
    let calls = 0;
    const pool = {
      connect: vi.fn(async () => {
        calls++;
        if (calls > 1 && calls <= 1 + failures) throw new Error('connect ECONNREFUSED');
        const client = new FakeClient();
        clients.push(client);
        return client;
      }),
    };
    const service = new EventService(pool as unknown as pg.Pool, {} as Database);
    return { service, clients, pool };
  }

  it('keeps trying, waiting longer each time, until Postgres is back', async () => {
    vi.useFakeTimers();
    const { service, clients, pool } = setupDown(3);
    await service.onModuleInit();

    clients[0].emit('error', new Error('connection lost'));
    await vi.advanceTimersByTimeAsync(1000); // try 1 fails
    await vi.advanceTimersByTimeAsync(2000); // try 2 fails
    await vi.advanceTimersByTimeAsync(4000); // try 3 fails
    expect(pool.connect).toHaveBeenCalledTimes(4);
    expect(clients).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(7999);
    expect(pool.connect).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1); // try 4, after 8 s, works
    expect(pool.connect).toHaveBeenCalledTimes(5);
    expect(clients[1].query).toHaveBeenCalledWith('LISTEN localess_events');

    await service.onModuleDestroy();
    expect(clients[1].releases).toBe(1);
  });

  it('waits at most 30 s between tries', async () => {
    vi.useFakeTimers();
    const { service, clients, pool } = setupDown(100);
    await service.onModuleInit();

    clients[0].emit('error', new Error('connection lost'));
    // 1 + 2 + 4 + 8 + 16 s, then 30 s each.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(pool.connect).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(pool.connect).toHaveBeenCalledTimes(7);
    await service.onModuleDestroy();
  });

  it('stops trying once the server stops', async () => {
    vi.useFakeTimers();
    const { service, clients, pool } = setupDown(100);
    await service.onModuleInit();

    clients[0].emit('error', new Error('connection lost'));
    await vi.advanceTimersByTimeAsync(1000);
    await service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(pool.connect).toHaveBeenCalledTimes(2);
  });
});
