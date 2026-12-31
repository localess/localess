import { describe, expect, it } from 'vitest';

import { PreviewUrlContext, previewUrlHasLocale, resolvePreviewUrl, unknownPreviewUrlPlaceholders } from './preview-url';

const german: PreviewUrlContext = {
  fullSlug: 'blog/hello',
  localeId: 'de',
  defaultLocaleId: 'en',
};
const defaultLocale: PreviewUrlContext = { ...german, localeId: 'default' };

describe('resolvePreviewUrl', () => {
  it('keeps the original convention for a URL without placeholders', () => {
    expect(resolvePreviewUrl('https://site.com/', german)).toBe('https://site.com/de/blog/hello');
    expect(resolvePreviewUrl('https://site.com/', defaultLocale)).toBe('https://site.com/blog/hello');
    expect(resolvePreviewUrl('https://site.com/api/draft?slug=', defaultLocale)).toBe('https://site.com/api/draft?slug=blog/hello');
  });

  it.each([
    ['https://site.com/{slug}', 'https://site.com/blog/hello'],
    ['https://site.com/{locale}/{slug}?token=t', 'https://site.com/de/blog/hello?token=t'],
    ['https://site.com/{slug}?lang={locale}', 'https://site.com/blog/hello?lang=de'],
    ['https://{locale}.site.com/{slug}', 'https://de.site.com/blog/hello'],
    ['https://site.com/api/draft?slug={slug}&locale={locale}', 'https://site.com/api/draft?slug=blog/hello&locale=de'],
  ])('fills %s', (url, expected) => {
    expect(resolvePreviewUrl(url, german)).toBe(expected);
  });

  it('uses the space default locale for {locale} on the default locale', () => {
    expect(resolvePreviewUrl('https://site.com/{locale}/{slug}', defaultLocale)).toBe('https://site.com/en/blog/hello');
  });

  it('encodes values per path segment, so they cannot change the URL structure', () => {
    const odd = { ...german, fullSlug: 'a b/c?d', localeId: 'x/../y' };

    expect(resolvePreviewUrl('https://site.com/{slug}?l={locale}', odd)).toBe('https://site.com/a%20b/c%3Fd?l=x%2F..%2Fy');
  });

  it('leaves unknown placeholders untouched', () => {
    expect(resolvePreviewUrl('https://site.com/{lang}/{slug}', german)).toBe('https://site.com/{lang}/blog/hello');
  });
});

describe('previewUrlHasLocale', () => {
  it('is false only for a URL whose placeholders leave the locale out: it opens the same page for every locale', () => {
    expect(previewUrlHasLocale('https://site.com/')).toBe(true);
    expect(previewUrlHasLocale('https://{locale}.site.com/{slug}')).toBe(true);
    expect(previewUrlHasLocale('https://site.com/{slug}')).toBe(false);
    expect(resolvePreviewUrl('https://site.com/{slug}', german)).toBe(resolvePreviewUrl('https://site.com/{slug}', defaultLocale));
  });
});

describe('unknownPreviewUrlPlaceholders', () => {
  it('lists placeholders that are not supported', () => {
    expect(unknownPreviewUrlPlaceholders('https://site.com/{lang}/{slug}/{id}')).toEqual(['{lang}', '{id}']);
    expect(unknownPreviewUrlPlaceholders('https://site.com/{locale}/{slug}')).toEqual([]);
    expect(unknownPreviewUrlPlaceholders('https://site.com/')).toEqual([]);
    // Known until 5.4.0.
    expect(unknownPreviewUrlPlaceholders('/{locale/}{parentSlug}/{documentId}')).toEqual(['{locale/}', '{parentSlug}', '{documentId}']);
  });
});
