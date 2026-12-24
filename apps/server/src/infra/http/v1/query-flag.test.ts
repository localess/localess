import { describe, expect, it } from 'vitest';

import { parseQueryFlag, readQueryFlags } from './query-flag.js';
import { V1Error } from './v1-error.js';

describe('parseQueryFlag', () => {
  it('is off when absent or false', () => {
    expect(parseQueryFlag(undefined)).toBe(false);
    expect(parseQueryFlag('false')).toBe(false);
  });

  it('is on for a bare flag (?x, parsed to the empty string) or true', () => {
    expect(parseQueryFlag('')).toBe(true);
    expect(parseQueryFlag('true')).toBe(true);
  });

  it('rejects any other spelling, and a repeated parameter', () => {
    for (const value of ['1', '0', 'yes', 'TRUE', 'False', ['true'], ['', '']]) expect(parseQueryFlag(value)).toBeUndefined();
  });
});

describe('readQueryFlags', () => {
  it('reads every named flag', () => {
    expect(readQueryFlags({ a: '', b: 'false', other: 'x' }, ['a', 'b', 'c'])).toEqual({ a: true, b: false, c: false });
  });

  it('throws a cached 400 naming the invalid flag', () => {
    let error: unknown;
    try {
      readQueryFlags({ resolveLink: '1' }, ['resolveLink']);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(V1Error);
    expect(error).toMatchObject({
      httpStatus: 400,
      message: "Invalid 'resolveLink'.",
      options: { details: 'resolveLink must be true or false, or no value', cacheControl: 'public, max-age=3600, s-maxage=3600' },
    });
  });
});
