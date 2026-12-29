import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { backgroundJobs } from '../src/infra/database/schema.js';
import { BackgroundJobRepository } from '../src/shared/repositories/background-job.repository.js';
import { type BackgroundJob, BackgroundJobService } from '../src/shared/services/background-job.service.js';
import { createSecondInstance, createTestApp, type TestApp } from './test-app.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The jobs the server starts by itself run once in their interval over all instances (`background_jobs`). */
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

  /** Another server on the same database, with this one job; started by `onApplicationBootstrap()`. */
  function instance(name: string, run: BackgroundJob['run'], everyMs?: number): BackgroundJobService {
    const service = new BackgroundJobService(t.app.get(BackgroundJobRepository));
    service.register({ name, run, everyMs });
    instances.push(service);
    return service;
  }

  const row = async (name: string) => (await t.db.select().from(backgroundJobs).where(eq(backgroundJobs.name, name)))[0];
  /** Its hour is over. */
  const makeDue = (name: string) =>
    t.db
      .update(backgroundJobs)
      .set({ nextRunAt: sql`now()` })
      .where(eq(backgroundJobs.name, name));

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

  it('every job of the server ran at its first start, and is due again in an hour, the webhook logs in a day: another server leaves them', async () => {
    const jobs = () => t.db.select().from(backgroundJobs).orderBy(backgroundJobs.name);
    const before = await jobs();
    expect(before.map(it => it.name)).toEqual(['asset-metadata-refresh', 'auth-cleanup', 'storage-sweep', 'webhook-log-cleanup']);
    for (const it of before) {
      expect(it.lastError).toBeNull();
      expect(it.lastFinishedAt!.getTime()).toBeGreaterThanOrEqual(it.lastStartedAt.getTime());
      expect(it.nextRunAt.getTime() - it.lastStartedAt.getTime()).toBe(it.name === 'webhook-log-cleanup' ? DAY : HOUR);
    }

    const other = await createSecondInstance(t);
    await other.close();
    expect(await jobs()).toEqual(before);
  });

  it('ten instances starting at once: the first gets the job, the others wait for the next hour', async () => {
    const run = vi.fn(() => Promise.resolve());
    const all = Array.from({ length: 10 }, () => instance('ten', run));
    for (const it of all) it.onApplicationBootstrap();
    await Promise.all(all.map(it => it.whenIdle()));
    expect(run).toHaveBeenCalledOnce();
  });

  it('when the job is due again, one of the waiting instances runs it', async () => {
    const run = vi.fn(() => Promise.resolve());
    const all = Array.from({ length: 5 }, () => instance('hourly', run, 1200));
    for (const it of all) it.onApplicationBootstrap();
    await Promise.all(all.map(it => it.whenIdle()));
    expect(run).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2), { timeout: 3000 });
    // Everyone's timer has gone off by now; the next hour is not there yet.
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a server that starts after the hour is over runs the job, one that starts before does not', async () => {
    const run = vi.fn(() => Promise.resolve());
    const start = async () => {
      const service = instance('restarted', run);
      service.onApplicationBootstrap();
      await service.whenIdle();
    };
    await start();
    await start();
    expect(run).toHaveBeenCalledOnce();
    // The same after a crash: its run counts, the next one comes when it is due.
    await makeDue('restarted');
    await start();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a run longer than the hour moves the next one on, so no other starts beside it', async () => {
    const work = held();
    const a = instance('long', work.run, 400);
    a.postponeMs = 50;
    a.onApplicationBootstrap();
    await work.started;
    const { lastStartedAt } = await row('long');
    await vi.waitFor(async () => expect((await row('long')).nextRunAt.getTime() - lastStartedAt.getTime()).toBeGreaterThan(900), {
      timeout: 3000,
    });
    const b = instance('long', work.run);
    b.onApplicationBootstrap();
    await b.whenIdle();
    expect(work.run).toHaveBeenCalledOnce();
    expect(work.signals[0].aborted).toBe(false);
  });

  it('a job due more often than a run is postponed does not start beside itself, and is due in its own interval after it', async () => {
    const work = held();
    const a = instance('often', work.run, 50);
    a.postponeMs = 2000;
    a.onApplicationBootstrap();
    await work.started;
    // Its interval is over several times; nothing has been postponed yet.
    await new Promise(resolve => setTimeout(resolve, 200));
    const b = instance('often', work.run, 50);
    b.onApplicationBootstrap();
    await b.whenIdle();
    expect(work.run).toHaveBeenCalledOnce();

    work.end();
    await a.whenIdle();
    const { nextRunAt, lastFinishedAt } = await row('often');
    expect(nextRunAt.getTime() - lastFinishedAt!.getTime()).toBe(50);
  });

  it('an instance that hung while another claimed the next run is told to stop, and leaves the row to it', async () => {
    const work = held();
    const a = instance('hung', work.run);
    a.postponeMs = 30;
    a.onApplicationBootstrap();
    await work.started;
    const other = '00000000-0000-7000-8000-0000000000fe';
    await t.db.update(backgroundJobs).set({ claimedBy: other }).where(eq(backgroundJobs.name, 'hung'));

    await vi.waitFor(() => expect(work.signals[0].aborted).toBe(true));
    work.end();
    await a.whenIdle();
    expect(await row('hung')).toMatchObject({ claimedBy: other, lastFinishedAt: null });
  });

  it('a failed run says why, and the next good one clears the error', async () => {
    const run = vi.fn<BackgroundJob['run']>().mockRejectedValueOnce(new Error('no space left on device')).mockResolvedValue(undefined);
    const a = instance('failing', run);
    a.onApplicationBootstrap();
    await a.whenIdle();
    expect(await row('failing')).toMatchObject({ lastError: 'no space left on device', lastFinishedAt: expect.any(Date) });
    await makeDue('failing');
    const b = instance('failing', run);
    b.onApplicationBootstrap();
    await b.whenIdle();
    expect(run).toHaveBeenCalledTimes(2);
    expect((await row('failing')).lastError).toBeNull();
  });

  it('a database that is away for a moment does not end the job for good', async () => {
    const run = vi.fn(() => Promise.resolve());
    const a = instance('away', run);
    a.postponeMs = 50;
    vi.spyOn(t.app.get(BackgroundJobRepository), 'claim').mockRejectedValueOnce(new Error('connection refused'));
    a.onApplicationBootstrap();
    await a.whenIdle();
    expect(run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce(), { timeout: 3000 });
  });

  it('a stopping server tells its job and waits for it; the next server to start goes on at once', async () => {
    const work = held();
    const a = instance('stopping', work.run);
    a.onApplicationBootstrap();
    await work.started;
    a.beforeApplicationShutdown();
    expect(work.signals[0].aborted).toBe(true);
    let stopped = false;
    const shutdown = a.onApplicationShutdown().then(() => (stopped = true));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(stopped).toBe(false);
    work.end();
    await shutdown;
    expect((await row('stopping')).lastFinishedAt).not.toBeNull();

    const rest = vi.fn(() => Promise.resolve());
    const b = instance('stopping', rest);
    b.onApplicationBootstrap();
    await b.whenIdle();
    expect(rest).toHaveBeenCalledOnce();
    // That one was not cut off: the job is due in an hour again, also after a stop.
    b.beforeApplicationShutdown();
    await b.onApplicationShutdown();
    expect((await row('stopping')).nextRunAt.getTime()).toBeGreaterThan(Date.now() + HOUR / 2);
  });

  it('a name is registered once', () => {
    const a = instance('twice', () => Promise.resolve());
    expect(() => a.register({ name: 'twice', run: () => Promise.resolve() })).toThrow('registered twice');
  });
});
