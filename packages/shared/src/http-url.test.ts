import { describe, expect, it } from 'vitest';

import { isHttpUrl } from './http-url.js';

describe('isHttpUrl', () => {
  it.each(['https://example.com/me.png', 'http://localhost:4200/a', 'HTTPS://EXAMPLE.COM'])('takes %s', value => {
    expect(isHttpUrl(value)).toBe(true);
  });

  it.each([
    '',
    'example.com/me.png',
    '/me.png',
    '//example.com/me.png',
    'https://',
    'javascript:alert(1)',
    'data:image/png;base64,AA',
    'ftp://a.b/c',
  ])('refuses %s', value => {
    expect(isHttpUrl(value)).toBe(false);
  });
});
