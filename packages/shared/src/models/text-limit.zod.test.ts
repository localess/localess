import { describe, expect, it } from 'vitest';

import { zAssetUpdate, zAssetUpload } from './asset.zod.js';
import { zSchemaUpdate } from './schema.zod.js';
import { zSpaceEnvironmentCreate } from './space.zod.js';
import { zTranslationCreate, zTranslationUpdate } from './translation.zod.js';

describe('labels, descriptions, alt texts and preview URLs', () => {
  const labelled = {
    'a new translation': (labels: string[]) => zTranslationCreate.safeParse({ key: 'nav', locales: {}, labels }),
    'a changed translation': (labels: string[]) => zTranslationUpdate.safeParse({ labels }),
    'a schema': (labels: string[]) => zSchemaUpdate.safeParse({ labels }),
  };
  it.each(Object.entries(labelled))('%s takes labels of 2-50 characters without spaces', (_, parse) => {
    expect(parse([]).success).toBe(true);
    expect(parse(['ui', 'l'.repeat(50)]).success).toBe(true);
    for (const label of ['', 'x', 'two words', ' ui', 'l'.repeat(51)]) {
      expect(parse(['ui', label]).error?.issues[0].path, label).toEqual(['labels', 1]);
    }
  });

  it('a translation takes 100 labels', () => {
    const labels = Array.from({ length: 101 }, (_, i) => `label-${i}`);
    expect(zTranslationUpdate.safeParse({ labels: labels.slice(1) }).success).toBe(true);
    expect(zTranslationUpdate.safeParse({ labels }).success).toBe(false);
  });

  it('a description has up to 250 characters, an alt text 500, a preview URL 2048', () => {
    const url = (length: number) => 'https://example.com/'.padEnd(length, 'p');
    for (const [parse, max] of [
      [(length: number) => zTranslationUpdate.safeParse({ description: 'd'.repeat(length) }), 250],
      [(length: number) => zSchemaUpdate.safeParse({ description: 'd'.repeat(length) }), 250],
      [(length: number) => zAssetUpdate.safeParse({ alt: 'a'.repeat(length) }), 500],
      [(length: number) => zAssetUpload.safeParse({ alt: 'a'.repeat(length) }), 500],
      [(length: number) => zSpaceEnvironmentCreate.safeParse({ name: 'QA', url: url(length) }), 2048],
    ] as const) {
      expect(parse(max).success).toBe(true);
      expect(parse(max + 1).success).toBe(false);
    }
  });
});
