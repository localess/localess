import { searchText } from '@localess/shared';

/**
 * A test for whether any of the given texts holds `search`, ignoring case and diacritics (`searchText` in
 * `@localess/shared`, the same rules as the server's locale search); undefined for a blank search, which filters nothing.
 * Build it once per search, not once per row.
 */
export function searchMatcher(search: string): ((...texts: (string | null | undefined)[]) => boolean) | undefined {
  const term = searchText(search.trim());
  if (!term) return undefined;
  return (...texts) => texts.some(text => !!text && searchText(text).includes(term));
}
