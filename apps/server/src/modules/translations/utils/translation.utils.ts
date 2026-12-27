import { Translation } from '@localess/shared';

/**
 * The values actually stored for one locale: keys with no value, or an empty one, are left out
 * rather than filled from the fallback locale the way published translation files are.
 * @param {Map<string, Translation>} translations translation documents keyed by id
 * @param {string} locale locale to read
 * @return {Record<string, string>} stored values keyed by translation id
 */
export function storedLocaleValues(translations: Map<string, Translation>, locale: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [id, translation] of translations) {
    const value = translation.locales[locale];
    if (value) values[id] = value;
  }
  return values;
}

/**
 * The flat `{key: value}` map for one locale, filling gaps from the default locale: what the CDN API serves for a
 * locale.
 */
export function buildTranslationMap(
  rows: { key: string; locales: Record<string, string> }[],
  locale: string,
  defaultLocale: string,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const row of rows) values[row.key] = row.locales[locale] || row.locales[defaultLocale];
  return values;
}

/** The 404 of a CDN translations read when the space never published. */
export const TRANSLATIONS_NOT_FOUND = {
  message: 'Translations not found',
  details: 'This space has not published its translations yet.',
} as const;
