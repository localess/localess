import { describe, expect, it } from 'vitest';

import { zAssetFolderCreate, zAssetUpdate, zAssetUpload } from './asset.zod.js';
import { zContentCreate, zContentUpdate } from './content.zod.js';

const requests = {
  'a new document': (name: string) => zContentCreate.safeParse({ kind: 'document', name, slug: 'a', schema: 'page' }),
  'a new content folder': (name: string) => zContentCreate.safeParse({ kind: 'folder', name, slug: 'a' }),
  'a renamed content': (name: string) => zContentUpdate.safeParse({ name }),
  'a new asset folder': (name: string) => zAssetFolderCreate.safeParse({ name }),
  'a renamed asset': (name: string) => zAssetUpdate.safeParse({ name }),
};

describe('the name of a document, an asset or a folder', () => {
  it.each(Object.entries(requests))('%s takes 1-250 characters, spaces around removed', (_, parse) => {
    for (const name of ['A', 'n'.repeat(250)]) expect(parse(name).success).toBe(true);
    expect(parse(` ${'n'.repeat(250)} `).data).toMatchObject({ name: 'n'.repeat(250) });
    for (const name of ['', ' ', 'n'.repeat(251)]) expect(parse(name).error?.issues.map(it => it.path)).toEqual([['name']]);
  });

  it('an upload takes a longer one, which the server cuts', () => {
    expect(zAssetUpload.safeParse({ name: 'n'.repeat(300) }).success).toBe(true);
    expect(zAssetUpload.safeParse({ name: ' ' }).success).toBe(false);
  });
});
