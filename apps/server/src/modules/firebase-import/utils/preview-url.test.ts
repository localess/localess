import { describe, expect, it } from 'vitest';

import { importedPreviewUrl } from './preview-url.js';

const SLUG = '{slug} is the full slug now (blog/hello), no longer its last part: check the URL';

describe('importedPreviewUrl', () => {
  it.each([
    ['https://site.com/', 'https://site.com/', []],
    ['https://site.com/{fullSlug}?lang={locale}', 'https://site.com/{slug}?lang={locale}', []],
    ['https://site.com/{locale}/{parentSlug}/{slug}', 'https://site.com/{locale}/{slug}', []],
    ['https://site.com/{locale/}{fullSlug}', 'https://site.com/', []],
    ['https://site.com/blog/{slug}', 'https://site.com/blog/{slug}', [SLUG]],
    ['https://site.com/{locale/}{fullSlug}?a=1', 'https://site.com/{locale/}{slug}?a=1', ['no longer known, edit the URL: {locale/}']],
    [
      'https://{documentId}.site.com/{documentId}',
      'https://{documentId}.site.com/{documentId}',
      ['no longer known, edit the URL: {documentId}'],
    ],
  ])('%s', (url, expected, expectedWarnings) => {
    const warnings: string[] = [];
    expect(importedPreviewUrl(url, it => warnings.push(it))).toBe(expected);
    expect(warnings).toEqual(expectedWarnings);
  });
});
