import { describe, expect, it } from 'vitest';

import { WorkLimiter, WorkLimiterFullError } from './work-limiter.js';

/** A job that runs until `finish()` is called. */
function gate<T>(value: T) {
  let finish!: () => void;
  const done = new Promise<void>(resolve => (finish = resolve));
  let started = false;
  const job = async (): Promise<T> => {
    started = true;
    await done;
    return value;
  };
  return { job, finish, started: () => started };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

describe('WorkLimiter', () => {
  it('runs up to its slots at once and queues the next ones, first come first served', async () => {
    const limiter = new WorkLimiter(2, 5);
    const [a, b, c, d] = [gate('a'), gate('b'), gate('c'), gate('d')];
    const results = [a, b, c, d].map(g => limiter.run(g.job));
    await tick();
    expect([a, b, c, d].map(g => g.started())).toEqual([true, true, false, false]);

    a.finish();
    await tick();
    expect([c.started(), d.started()]).toEqual([true, false]);

    b.finish();
    c.finish();
    await tick();
    expect(d.started()).toBe(true);
    d.finish();
    expect(await Promise.all(results)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('refuses at once, without running it, a job beyond the queue', async () => {
    const limiter = new WorkLimiter(1, 1);
    const [a, b, c] = [gate(1), gate(2), gate(3)];
    const first = limiter.run(a.job);
    const second = limiter.run(b.job);
    await expect(limiter.run(c.job)).rejects.toBeInstanceOf(WorkLimiterFullError);
    expect(c.started()).toBe(false);

    a.finish();
    b.finish();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
  });

  it('frees the slot of a job that fails', async () => {
    const limiter = new WorkLimiter(1, 0);
    await expect(limiter.run(() => Promise.reject(new Error('sharp failed')))).rejects.toThrow('sharp failed');
    await expect(limiter.run(() => Promise.resolve('next'))).resolves.toBe('next');
  });
});
