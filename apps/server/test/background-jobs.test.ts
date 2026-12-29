import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { backgroundJobs } from '../src/infra/database/schema.js';
import { BackgroundJobRepository } from '../src/shared/repositories/background-job.repository.js';
import { type BackgroundJob, BackgroundJobService } from '../src/shared/services/background-job.service.js';
import { createTestApp, type TestApp } from './test-app.js';

/** The jobs the server starts by itself run on one instance at a time (`background_jobs`). */
describe('background jobs', () => {
  let t: TestApp;
  const instances: BackgroundJobService[] = [];
  const ends: (() => void)[] = [];

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    // A failed test must not leave its run going: the shutdown waits for it.
    for (const end of ends.splice(0)) end();
    for (const instance of instances.splice(0)) {
      instance.beforeApplicationShutdown();
      await instance.onApplicationShutdown();
    }
  });

  afterAll(() => t?.close());

  /** Another server on the same database, with this one job. */
  function instance(name: string, run: BackgroundJob['run']): BackgroundJobService {
    const service = new BackgroundJobService(t.app.get(BackgroundJobRepository));
    service.register({ name, run });
    instances.push(service);
    return service;
  }

  const row = async (name: string) => (await t.db.select().from(backgroundJobs).where(eq(backgroundJobs.name, name)))[0];

  /** A run that lasts until `end()`; `started` resolves once it is going. */
  function held() {
    let end = () => {};
    let going = () => {};
    const started = new Promise<void>(resolve => (going = resolve));
    const until = new Promise<void>(resolve => (end = resolve));
    const signals: AbortSignal[] = [];
    ends.push(end);
    const run = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      going();
      return until;
    });
    return { run, started, end, signals };
  }

  it('every job of the server ran at its start and is free again', async () => {
    const rows = await t.db.select().from(backgroundJobs).orderBy(backgroundJobs.name);
    expect(rows.map(it => it.name)).toEqual(['asset-metadata-refresh', 'auth-cleanup', 'storage-sweep', 'webhook-log-cleanup']);
    for (const it of rows) {
      expect(it).toMatchObject({ lockedBy: null, lockedUntil: null, lastError: null });
      expect(it.lastFinishedAt!.getTime()).toBeGreaterThanOrEqual(it.lastStartedAt!.getTime());
    }
  });

  it('ten instances starting at once: one runs the job, the others leave it', async () => {
    const work = held();
    const all = Array.from({ length: 10 }, () => instance('ten', work.run));
    for (const it of all) it.onApplicationBootstrap();
    await work.started;
    // Nine were refused and are idle; the one at work holds the lease.
    let idle = 0;
    for (const it of all) void it.whenIdle().then(() => idle++);
    await vi.waitFor(() => expect(idle).toBe(9));
    expect(work.run).toHaveBeenCalledOnce();
    expect(await row('ten')).toMatchObject({ lockedBy: expect.any(String), lastFinishedAt: null });

    work.end();
    await Promise.all(all.map(it => it.whenIdle()));
    expect(await row('ten')).toMatchObject({ lockedBy: null, lockedUntil: null, lastFinishedAt: expect.any(Date) });
  });

  it('the next run comes after the first is over, on any instance', async () => {
    const run = vi.fn(() => Promise.resolve());
    const [a, b] = [instance('again', run), instance('again', run)];
    a.kick('again');
    await a.whenIdle();
    b.hourly();
    await b.whenIdle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a long run keeps its lease', async () => {
    const work = held();
    const [a, b] = [instance('long', work.run), instance('long', work.run)];
    Object.assign(a, { leaseMs: 300, heartbeatMs: 50 });
    a.kick('long');
    await work.started;
    const first = (await row('long')).lockedUntil!;
    await vi.waitFor(async () => expect((await row('long')).lockedUntil!.getTime()).toBeGreaterThan(first.getTime() + 300));

    b.kick('long');
    await b.whenIdle();
    expect(work.run).toHaveBeenCalledOnce();
    expect(work.signals[0].aborted).toBe(false);
    work.end();
    await a.whenIdle();
  });

  it('a crashed instance frees the job when its lease ends: the one refused before takes it over by itself', async () => {
    // The row a server leaves that was killed in the middle of a run.
    await t.app.get(BackgroundJobRepository).claim('crashed', '00000000-0000-7000-8000-0000000000ff', 250);
    const run = vi.fn(() => Promise.resolve());
    const b = instance('crashed', run);
    b.leaseMs = 300;
    b.onApplicationBootstrap();
    await b.whenIdle();
    expect(run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce(), { timeout: 3000 });
  });

  it('an instance that lost its lease is told to stop, and does not free the job of the one that took over', async () => {
    const work = held();
    const a = instance('lost', work.run);
    a.heartbeatMs = 30;
    a.kick('lost');
    await work.started;
    // It hung for longer than its lease, and another one started the job.
    await t.db
      .update(backgroundJobs)
      .set({ lockedUntil: sql`now() - interval '1 second'` })
      .where(eq(backgroundJobs.name, 'lost'));
    const other = '00000000-0000-7000-8000-0000000000fe';
    await t.db
      .update(backgroundJobs)
      .set({ lockedBy: other, lockedUntil: sql`now() + interval '1 minute'` })
      .where(eq(backgroundJobs.name, 'lost'));

    await vi.waitFor(() => expect(work.signals[0].aborted).toBe(true));
    work.end();
    await a.whenIdle();
    expect(await row('lost')).toMatchObject({ lockedBy: other, lastFinishedAt: null });
  });

  it('a failed run says why, frees the job, and the next good one clears the error', async () => {
    const run = vi.fn<BackgroundJob['run']>().mockRejectedValueOnce(new Error('no space left on device')).mockResolvedValue(undefined);
    const a = instance('failing', run);
    a.kick('failing');
    await a.whenIdle();
    expect(await row('failing')).toMatchObject({ lockedBy: null, lastError: 'no space left on device', lastFinishedAt: expect.any(Date) });
    a.kick('failing');
    await a.whenIdle();
    expect((await row('failing')).lastError).toBeNull();
  });

  it('a stopping server tells its job, waits for it, and starts none', async () => {
    const work = held();
    const a = instance('stopping', work.run);
    a.kick('stopping');
    await work.started;
    a.beforeApplicationShutdown();
    expect(work.signals[0].aborted).toBe(true);
    let stopped = false;
    const shutdown = a.onApplicationShutdown().then(() => (stopped = true));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(stopped).toBe(false);
    work.end();
    await shutdown;
    expect(await row('stopping')).toMatchObject({ lockedBy: null, lockedUntil: null });
    a.kick('stopping');
    await a.whenIdle();
    expect(work.run).toHaveBeenCalledOnce();
  });

  it('a name is registered once', () => {
    const a = instance('twice', () => Promise.resolve());
    expect(() => a.register({ name: 'twice', run: () => Promise.resolve() })).toThrow('registered twice');
  });
});
