import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DEEPL_SOURCE_SUPPORT_LOCALES,
  DEEPL_TARGET_SUPPORT_LOCALES,
  GCP_SOURCE_SUPPORT_LOCALES,
  GCP_TARGET_SUPPORT_LOCALES,
  isSameTranslationLanguage,
  toTranslationLocale,
} from './locales.js';

/**
 * The Google locale lists used to exist twice (server and UI) with a parity test between them. They
 * are defined once now; what is left to guard is the shape of the lists themselves.
 */
describe('Google locale lists', () => {
  /**
   * Pulls the quoted codes out of `const <listName> = [...]`, ignoring the surrounding prose.
   *
   * Anchored on the `=` rather than on the first `[`: the empty lists are annotated `string[]`, and
   * that bracket pair would otherwise be read as the literal, making every list parse as empty.
   */
  function codesOf(source: string, listName: string): string[] {
    const match = new RegExp(`const ${listName}[^=]*=\\s*\\[([^\\]]*)]`).exec(source);
    expect(match, `${listName} is declared as an array literal`).not.toBeNull();
    return (match![1].match(/'[^']*'/g) ?? []).map(it => it.replaceAll("'", ''));
  }

  const source = () => readFile(join(import.meta.dirname, 'locales.ts'), 'utf8');

  // A code in both one-way lists would be bidirectional written the long way, and would make the
  // two derived sets agree for the wrong reason.
  it('keeps the one-way lists disjoint from each other and from the bidirectional one', async () => {
    const text = await source();
    const bidirectional = codesOf(text, 'GCP_BIDIRECTIONAL_LOCALES');
    const sourceOnly = codesOf(text, 'GCP_SOURCE_ONLY_LOCALES');
    const targetOnly = codesOf(text, 'GCP_TARGET_ONLY_LOCALES');

    expect(bidirectional.length).toBeGreaterThan(100);
    expect(sourceOnly.filter(it => targetOnly.includes(it))).toEqual([]);
    expect([...sourceOnly, ...targetOnly].filter(it => bidirectional.includes(it))).toEqual([]);
  });

  it('has no duplicates in the bidirectional list', async () => {
    const codes = codesOf(await source(), 'GCP_BIDIRECTIONAL_LOCALES');

    expect(codes).toEqual([...new Set(codes)]);
  });
});

describe('toTranslationLocale', () => {
  it.each([
    ['de', 'de'],
    ['de-AT', 'de'],
    ['en-US', 'en'],
    ['pt-BR', 'pt-BR'],
    ['pt-AO', 'pt-PT'],
    ['zh', 'zh-CN'],
    ['zh-Hans-SG', 'zh-CN'],
    ['zh-Hant', 'zh-TW'],
    ['zh-Hant-HK', 'zh-TW'],
    ['he-IL', 'he'],
    ['uz-Cyrl', undefined],
    ['not a locale', undefined],
  ])('sends %s to Google as %s', (locale, code) => {
    expect(toTranslationLocale(locale, GCP_TARGET_SUPPORT_LOCALES)).toBe(code);
  });

  it.each([
    ['en', 'en-US'],
    ['en-US', 'en-US'],
    ['en-AU', 'en-GB'],
    ['pt', 'pt-BR'],
    ['pt-PT', 'pt-PT'],
    ['pt-MZ', 'pt-PT'],
    ['es-MX', 'es'],
    ['es-419', 'es-419'],
    ['zh-Hans-SG', 'zh-Hans'],
    ['zh-Hant-TW', 'zh-Hant'],
    ['nb-NO', 'nb'],
    ['sr', undefined],
  ])('sends %s to DeepL as target %s', (locale, code) => {
    expect(toTranslationLocale(locale, DEEPL_TARGET_SUPPORT_LOCALES)).toBe(code);
  });

  it.each([
    ['en-GB', 'en'],
    ['pt-BR', 'pt'],
    ['zh-Hans-CN', 'zh'],
    ['zh-Hant-TW', undefined],
  ])('sends %s to DeepL as source %s', (locale, code) => {
    expect(toTranslationLocale(locale, DEEPL_SOURCE_SUPPORT_LOCALES)).toBe(code);
  });

  it('never falls back to the language in another script', () => {
    expect(toTranslationLocale('sr-Latn-RS', new Set(['sr']))).toBeUndefined();
    expect(toTranslationLocale('sr-Cyrl-RS', new Set(['sr']))).toBe('sr');
    expect(toTranslationLocale('pa-Arab-PK', GCP_SOURCE_SUPPORT_LOCALES)).toBe('pa-Arab');
  });

  it('lists DeepL targets the way deepl-node accepts them', () => {
    expect(DEEPL_TARGET_SUPPORT_LOCALES.has('en')).toBe(false);
    expect(DEEPL_TARGET_SUPPORT_LOCALES.has('pt')).toBe(false);
  });
});

describe('isSameTranslationLanguage', () => {
  it('is one language in one script', () => {
    expect(isSameTranslationLanguage('en-US', 'en-GB')).toBe(true);
    expect(isSameTranslationLanguage('pt', 'pt-PT')).toBe(true);
    expect(isSameTranslationLanguage('zh-CN', 'zh-TW')).toBe(false);
    expect(isSameTranslationLanguage('de', 'en')).toBe(false);
    expect(isSameTranslationLanguage('not a locale', 'not a locale')).toBe(false);
  });
});
