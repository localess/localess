import { describe, expect, it } from 'vitest';

import { cutText } from './cut-text.js';

describe('cutText', () => {
  it('keeps a text that fits as it is, spaces around included', () => {
    expect(cutText('', 5)).toBe('');
    expect(cutText('hello', 5)).toBe('hello');
    expect(cutText(' ab ', 5)).toBe(' ab ');
  });

  it('cuts a longer one, without a space at the new end', () => {
    expect(cutText('hello world', 5)).toBe('hello');
    expect(cutText('hello world', 6)).toBe('hello');
    expect(cutText('hello world', 7)).toBe('hello w');
  });

  it('never cuts inside an emoji or an accented letter', () => {
    // 😀 is two units, the family eleven, the flag four, `é` a letter and its accent.
    expect(cutText('abc😀', 4)).toBe('abc');
    expect(cutText('abc😀d', 5)).toBe('abc😀');
    expect(cutText('a👨‍👩‍👧‍👦b', 11)).toBe('a');
    expect(cutText('a👨‍👩‍👧‍👦b', 12)).toBe('a👨‍👩‍👧‍👦');
    expect(cutText('a🇲🇩b', 3)).toBe('a');
    expect(cutText('cafe\u0301s', 4)).toBe('caf');
  });

  it('a single character longer than the limit is still cut to something that can be sent in a URL', () => {
    const cut = cutText(`😀${'\u0301'.repeat(20)}`, 10);
    expect(cut).toHaveLength(10);
    expect(cutText('👨‍👩‍👧‍👦', 4)).toBe('👨\u200d');
    expect(() => encodeURIComponent(cut + cutText('👨‍👩‍👧‍👦', 4))).not.toThrow();
  });
});
