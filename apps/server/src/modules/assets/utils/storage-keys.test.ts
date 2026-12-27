import { describe, expect, it } from 'vitest';

import { assetPrefix, originalKey, previewKey, thumbnailKey } from './storage-keys.js';

describe('asset storage keys', () => {
  it('stores the upload by its original name under the asset prefix', () => {
    expect(originalKey('s1', 'a1', 'photo.jpg')).toBe('spaces/s1/assets/a1/photo.jpg');
  });

  it('keeps the platform thumbnail and preview in renditions/', () => {
    expect(thumbnailKey('s1', 'a1')).toBe('spaces/s1/assets/a1/renditions/thumbnail.webp');
    expect(previewKey('s1', 'a1')).toBe('spaces/s1/assets/a1/renditions/preview.webp');
  });

  it('keeps every file of an asset under its prefix, so deleting the prefix deletes them all', () => {
    const prefix = assetPrefix('s1', 'a1');
    expect(prefix).toBe('spaces/s1/assets/a1/');
    expect(originalKey('s1', 'a1', 'photo.jpg').startsWith(prefix)).toBe(true);
    expect(thumbnailKey('s1', 'a1').startsWith(prefix)).toBe(true);
    expect(previewKey('s1', 'a1').startsWith(prefix)).toBe(true);
  });
});
