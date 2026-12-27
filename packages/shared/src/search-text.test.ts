import { describe, expect, it } from 'vitest';

import { searchText } from './search-text.js';

describe('searchText', () => {
  it('drops case and diacritics', () => {
    expect(searchText('Māori')).toBe('maori');
    expect(searchText('Norwegian Bokmål')).toBe('norwegian bokmal');
    expect(searchText('Łódź')).toBe('lodz');
    expect(searchText('Straße')).toBe('strasse');
    expect(searchText('Ærø')).toBe('aero');
    expect(searchText('Ελληνικά')).toBe('ελληνικα');
  });

  it('reads curly apostrophes as straight ones, and ё as е', () => {
    expect(searchText('French (Côte d’Ivoire)')).toBe("french (cote d'ivoire)");
    expect(searchText('Ёлка')).toBe('елка');
  });

  it('keeps the letters a mark makes in other scripts', () => {
    expect(searchText('日本語')).toBe('日本語');
    expect(searchText('Йошкар-Ола')).toBe('йошкар-ола');
    expect(searchText('が')).toBe('が');
    expect(searchText('हिन्दी')).toBe('हिन्दी');
  });
});
