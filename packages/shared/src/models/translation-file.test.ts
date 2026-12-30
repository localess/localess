import { describe, expect, it } from 'vitest';

import { nestTranslations, readTranslationFile } from './translation-file.js';

describe('readTranslationFile', () => {
  it('reads a flat, a nested and a mixed file into the same keys', () => {
    const values = { 'nav.home': 'Home', 'nav.menu.open': 'Open', title: 'Shop' };
    for (const file of [
      values,
      { nav: { home: 'Home', menu: { open: 'Open' } }, title: 'Shop' },
      { 'nav.home': 'Home', nav: { 'menu.open': 'Open' }, title: 'Shop' },
    ]) {
      expect(readTranslationFile(file)).toEqual({ values, empty: [], problems: [] });
    }
  });

  it('keeps empty texts apart, and passes over an empty group', () => {
    expect(readTranslationFile({ a: '', nav: { home: '', x: 'X' }, none: {} })).toEqual({
      values: { 'nav.x': 'X' },
      empty: ['a', 'nav.home'],
      problems: [],
    });
  });

  it('names every value that is no text, or too long', () => {
    const { problems } = readTranslationFile({
      n: 5,
      b: true,
      nil: null,
      nav: { items: ['a'] },
      long: 'x'.repeat(10_001),
      ok: 'x'.repeat(10_000),
    });
    expect(problems).toEqual([
      { key: 'n', message: 'The value is a number, not a text.' },
      { key: 'b', message: 'The value is a boolean, not a text.' },
      { key: 'nil', message: 'The value is null, not a text.' },
      { key: 'nav.items', message: 'The value is a list, not a text.' },
      { key: 'long', message: 'The text has 10,001 characters; at most 10,000.' },
    ]);
  });

  it('refuses a key that is there flat and nested', () => {
    const { problems } = readTranslationFile({ 'nav.home': 'A', nav: { home: 'B' } });
    expect(problems).toEqual([{ key: 'nav.home', message: 'The key is in the file twice, flat and nested.' }]);
  });

  it('allows a text and a group of the same name, which only a mixed file can have', () => {
    expect(readTranslationFile({ button: 'Button', 'button.save': 'Save' }).values).toEqual({ button: 'Button', 'button.save': 'Save' });
  });

  it('refuses what is no object, and groups nested without end', () => {
    for (const file of [null, 'text', 5, ['a']]) {
      expect(readTranslationFile(file).problems).toEqual([{ key: '', message: 'It is not a JSON file of keys and texts.' }]);
    }
    const deep = JSON.parse(`${'{"a":'.repeat(20_000)}"x"${'}'.repeat(20_000)}`) as unknown;
    expect(readTranslationFile(deep).problems).toMatchObject([{ message: 'The groups are nested too deep.' }]);
  });

  it('takes the names every object has as keys, and refuses the one a request can not carry', () => {
    const file = JSON.parse('{"constructor":{"title":"C"},"toString":"S","__proto__":"P"}') as unknown;
    const { values, problems } = readTranslationFile(file);
    expect(Object.entries(values)).toEqual([
      ['constructor.title', 'C'],
      ['toString', 'S'],
    ]);
    expect(problems).toEqual([{ key: '__proto__', message: 'Invalid key.' }]);
  });
});

describe('nestTranslations', () => {
  it('is what readTranslationFile reads back', () => {
    const values = { 'nav.home': 'Home', 'nav.menu.open': 'Open', title: 'Shop', 'constructor.title': 'C' };
    const { nested, dropped } = nestTranslations(values);
    expect(nested).toMatchObject({ nav: { home: 'Home', menu: { open: 'Open' } }, title: 'Shop' });
    expect(dropped).toEqual([]);
    expect(readTranslationFile(JSON.parse(JSON.stringify(nested))).values).toEqual(values);
  });

  it('leaves out and names a text whose key is also a group, in any order', () => {
    expect(nestTranslations({ 'a.b.c': 'C', a: 'A', 'a.b': 'B', nav: 'N', navbar: 'M' })).toEqual({
      nested: { a: { b: { c: 'C' } }, nav: 'N', navbar: 'M' },
      dropped: ['a', 'a.b'],
    });
  });
});
