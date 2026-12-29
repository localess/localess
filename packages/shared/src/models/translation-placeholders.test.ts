import { describe, expect, it } from 'vitest';

import { comparePlaceholders, readPlaceholders } from './translation-placeholders.js';

describe('readPlaceholders', () => {
  it.each([
    ['Pay {amount} now', ['{amount}']],
    ['{0} of {1}', ['{0}', '{1}']],
    ['Hi {{name}}, {{ user.first-name }}', ['{{name}}', '{{user.first-name}}']],
    // i18next: unescaped, and with a format.
    ['{{- html}} {{val, number}}', ['{{html}}', '{{val}}']],
    ['{total, number, ::currency/EUR}', ['{total}']],
    // ICU: the name only; the branches are texts.
    ['You have {count, plural, =0 {none} one {one item} other {# items}}.', ['{count}']],
    ['{gender, select, male {{name} his} other {{name} their}}', ['{gender}']],
    // The same braces with something in front: Rails, JavaScript.
    ['%{user} ${total}', ['{user}', '{total}']],
    ['{größe}', ['{größe}']],
    ['{name} and {name}', ['{name}']],
    ['{{{raw}}}', ['{{raw}}']],
    // No names: Vue's literal, prose, JSON, open or empty braces, a percent sign, tags.
    ['{\'@\'} {two words} { "a": 1 } {} {{}} {open 50% off %s <b>x</b>', []],
    ['{a note about {name}}', ['{name}']],
    ['', []],
  ])('%s', (text, expected) => {
    expect(readPlaceholders(text)).toEqual(expected);
  });

  it('reads the longest text of braces only at once', () => {
    const started = Date.now();
    expect(readPlaceholders('{'.repeat(10_000))).toEqual([]);
    expect(readPlaceholders('{'.repeat(5_000) + '}'.repeat(5_000))).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('comparePlaceholders', () => {
  it('names what is missing and what the original does not have', () => {
    expect(comparePlaceholders('Pay {amount} now', 'Jetzt zahlen')).toEqual({ missing: ['{amount}'], unknown: [] });
    expect(comparePlaceholders('Pay {amount} now', 'Jetzt {amuont} zahlen')).toEqual({ missing: ['{amount}'], unknown: ['{amuont}'] });
    expect(comparePlaceholders('Hi {{name}}', 'Hallo {name}')).toEqual({ missing: ['{{name}}'], unknown: ['{name}'] });
    expect(comparePlaceholders('Hi', 'Hallo {name}')).toEqual({ missing: [], unknown: ['{name}'] });
  });

  it('takes another order and number, and other texts of a plural', () => {
    expect(comparePlaceholders('{a} and {b}', '{b}, {a}, {a}')).toBeUndefined();
    expect(
      comparePlaceholders('{count, plural, one {item} other {items}}', '{count, plural, one {Artikel} few {x} other {Artikel}}'),
    ).toBeUndefined();
    expect(comparePlaceholders('50% off', '50 % Rabatt')).toBeUndefined();
  });
});
