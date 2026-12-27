import { searchMatcher } from './search-matcher';

describe('searchMatcher', () => {
  it('finds a name typed without its accents, or with them', () => {
    const matches = searchMatcher(' maori ');
    expect(matches?.('Māori')).toBe(true);
    expect(searchMatcher('Māo')?.('Maori')).toBe(true);
    expect(searchMatcher("d'ivoire")?.('French (Côte d’Ivoire)')).toBe(true);
    expect(matches?.('Marathi')).toBe(false);
  });

  it('checks every text it is given, skipping missing ones', () => {
    const matches = searchMatcher('blog');
    expect(matches?.(undefined, 'Home', 'articles/blog')).toBe(true);
    expect(matches?.(null, 'Home')).toBe(false);
  });

  it('is undefined for a blank search', () => {
    expect(searchMatcher('')).toBeUndefined();
    expect(searchMatcher('   ')).toBeUndefined();
  });
});
