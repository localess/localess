import { Translation } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { storedLocaleValues } from './translation.utils.js';

// What a stored row adds to a model; the functions under test key rows by the map key, not by `id`.
const stored = { id: 'stored', key: 'stored', createdAt: {} as never, updatedAt: {} as never };

function translation(locales: Record<string, string>): Translation {
  return { locales, ...stored };
}

describe('storedLocaleValues', () => {
  it('returns only the values stored for the locale, without falling back', () => {
    const translations = new Map([
      ['nav.home', translation({ en: 'Home', de: 'Startseite' })],
      ['nav.about', translation({ en: 'About' })],
      ['nav.blog', translation({ en: 'Blog', de: '' })],
    ]);

    expect(storedLocaleValues(translations, 'de')).toEqual({ 'nav.home': 'Startseite' });
    expect(storedLocaleValues(translations, 'en')).toEqual({ 'nav.home': 'Home', 'nav.about': 'About', 'nav.blog': 'Blog' });
  });

  it('keeps PLURAL and ARRAY values as their stored JSON strings', () => {
    const translations = new Map([['items', translation({ en: '{"0":"No items","1":"One item"}' })]]);

    expect(storedLocaleValues(translations, 'en')).toEqual({ items: '{"0":"No items","1":"One item"}' });
  });
});
