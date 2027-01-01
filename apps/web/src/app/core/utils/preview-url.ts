import { CONTENT_DEFAULT_LOCALE } from '@localess/shared';

/** Values a preview environment URL can be filled with, see {@link resolvePreviewUrl}. */
export interface PreviewUrlContext {
  /** The document's full slug, e.g. `blog/hello`. */
  fullSlug: string;
  /** The selected locale id; `default` for the default locale. */
  localeId: string;
  /** The space's default locale id, used for `{locale}` on the default locale. */
  defaultLocaleId: string;
}

/** What an environment URL can have in braces: the locale's id, and the document's full slug. */
export const PREVIEW_URL_PLACEHOLDERS = ['{locale}', '{slug}'] as const;

const PLACEHOLDER = /\{[^{}]*\}/g;

/** Placeholders in `url` that {@link resolvePreviewUrl} doesn't know, e.g. `{lang}`. */
export function unknownPreviewUrlPlaceholders(url: string): string[] {
  return (url.match(PLACEHOLDER) ?? []).filter(it => !(PREVIEW_URL_PLACEHOLDERS as readonly string[]).includes(it));
}

/**
 * Whether the locale is part of what `url` opens. Not in `https://site.com/{slug}`: every locale opens the same page, where
 * the site shows its default locale.
 */
export function previewUrlHasLocale(url: string): boolean {
  return !url.includes('{') || url.includes('{locale}');
}

/**
 * Builds the preview URL of a document from an environment URL.
 *
 * A URL without placeholders gets the locale and the full slug at its end, the locale left out for the default locale:
 * `url + locale/ + fullSlug`. Otherwise each placeholder is replaced, URL-encoded: `{locale}` (for the default locale the
 * space's default locale id) and `{slug}` (the full slug, encoded per path segment). Unknown placeholders are left as they
 * are; the settings form refuses them and the preview doesn't load them.
 *
 * The result is not checked here: pass it through `isSafePreviewUrl` before loading it.
 */
export function resolvePreviewUrl(url: string, context: PreviewUrlContext): string {
  const isDefaultLocale = context.localeId === CONTENT_DEFAULT_LOCALE.id;
  if (!url.includes('{')) {
    const localePart = isDefaultLocale ? '' : `${context.localeId}/`;
    return `${url}${localePart}${context.fullSlug}`;
  }
  const values: Record<string, string | undefined> = {
    '{locale}': encodeURIComponent(isDefaultLocale ? context.defaultLocaleId : context.localeId),
    '{slug}': context.fullSlug.split('/').map(encodeURIComponent).join('/'),
  } satisfies Record<(typeof PREVIEW_URL_PLACEHOLDERS)[number], string>;
  return url.replace(PLACEHOLDER, match => values[match] ?? match);
}
