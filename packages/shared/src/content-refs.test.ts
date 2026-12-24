import { describe, expect, it } from 'vitest';

import { contentRefs } from './content-refs.js';

describe('contentRefs', () => {
  it('lists the assets, references and content links used anywhere in a document, in every locale', () => {
    const refs = contentRefs({
      _id: 'doc',
      _schema: 'page',
      image: { kind: 'asset', uri: 'a2' },
      image_i18n_de: { kind: 'asset', uri: 'a1' },
      author: { kind: 'reference', uri: 'r1' },
      related: [
        { kind: 'reference', uri: 'r2' },
        { kind: 'reference', uri: 'r1' },
      ],
      site: { kind: 'link', type: 'url', target: '_blank', uri: 'https://example.com' },
      site_i18n_fr: { kind: 'link', type: 'content', target: '_self', uri: 'c1' },
      blocks: [
        {
          _id: 'b1',
          _schema: 'card',
          gallery: [
            { kind: 'asset', uri: 'a3' },
            { kind: 'asset', uri: 'a2' },
          ],
        },
      ],
      title: 'Not a reference',
    });
    expect(refs).toEqual({ assets: ['a1', 'a2', 'a3'], references: ['r1', 'r2'], links: ['c1'] });
  });

  it('leaves out a field left empty in the editor (its kind, without a uri or with an empty one)', () => {
    const refs = contentRefs({
      _id: 'doc',
      _schema: 'page',
      image: { kind: 'asset', uri: '' },
      author: { kind: 'reference' },
      site: { kind: 'link', type: 'content', target: '_self', uri: '' },
    } as never);
    expect(refs).toEqual({ assets: [], references: [], links: [] });
  });
});
