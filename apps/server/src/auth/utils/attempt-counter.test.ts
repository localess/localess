import { describe, expect, it } from 'vitest';

import { AttemptCounter } from './attempt-counter.js';

describe('AttemptCounter', () => {
  it('limits a key after max attempts until its window ends', () => {
    const counter = new AttemptCounter(2, 60_000);
    counter.add('a', 0);
    expect(counter.retryAfter('a', 1_000)).toBe(0);
    counter.add('a', 1_000);
    expect(counter.retryAfter('a', 1_000)).toBe(59);
    expect(counter.retryAfter('b', 1_000)).toBe(0);
    expect(counter.retryAfter('a', 60_000)).toBe(0);
    counter.add('a', 60_000);
    expect(counter.retryAfter('a', 60_000)).toBe(0);
  });

  it('forgets a cleared key', () => {
    const counter = new AttemptCounter(1, 60_000);
    counter.add('a', 0);
    expect(counter.retryAfter('a', 0)).toBe(60);
    counter.clear('a');
    expect(counter.retryAfter('a', 0)).toBe(0);
  });

  it('clears every key a predicate accepts, and only those', () => {
    const counter = new AttemptCounter(1, 60_000);
    for (const key of ['a\n1', 'a\n2', 'ab\n1', 'b\n1']) counter.add(key, 0);
    counter.clearWhere(key => key.startsWith('a\n'));
    expect(['a\n1', 'a\n2', 'ab\n1', 'b\n1'].map(key => counter.retryAfter(key, 0))).toEqual([0, 0, 60, 60]);
  });

  it('keeps at most maxKeys keys, dropping expired ones first, then the oldest', () => {
    const counter = new AttemptCounter(1, 1_000, 2);
    counter.add('old', 0);
    counter.add('kept', 500);
    counter.add('new', 1_200);
    expect(counter.retryAfter('old', 1_200)).toBe(0);
    expect(counter.retryAfter('kept', 1_200)).toBe(1);
    expect(counter.retryAfter('new', 1_200)).toBe(1);

    counter.add('newest', 1_300);
    expect(counter.retryAfter('kept', 1_300)).toBe(0);
    expect(counter.retryAfter('new', 1_300)).toBe(1);
    expect(counter.retryAfter('newest', 1_300)).toBe(1);
  });
});
