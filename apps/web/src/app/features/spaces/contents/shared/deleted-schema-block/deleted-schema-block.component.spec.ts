import { ContentSummaryWithPath } from '@core/utils/content-summaries';
import { AssetFileSummary, ContentData, ContentKind } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { storedEntries } from './deleted-schema-block.component';

const contentById = new Map<string, ContentSummaryWithPath>([
  ['doc-1', { id: 'doc-1', kind: ContentKind.DOCUMENT, name: 'Home', slug: 'home', fullSlug: 'en/home' } as ContentSummaryWithPath],
]);
const assetFileById = new Map<string, AssetFileSummary>([
  ['file-1', { id: 'file-1', name: 'logo', extension: '.png' } as AssetFileSummary],
]);

describe('storedEntries', () => {
  it('shows every stored key but the ids, sorted, each value as text', () => {
    const data = {
      _id: 'b',
      _schema: 'banner',
      title: 'Hello',
      title_i18n_de: 'Hallo',
      count: 3,
      visible: false,
      tags: ['red', 'blue'],
      body: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'One ' },
              { type: 'text', text: 'line' },
            ],
          },
          { type: 'paragraph', content: [{ type: 'text', text: 'Two' }] },
        ],
      },
      extra: { a: 1 },
    } as unknown as ContentData;

    expect(storedEntries(data, { contentById, assetFileById })).toEqual([
      { key: 'body', label: 'body', text: 'One line\nTwo' },
      { key: 'count', label: 'count', text: '3' },
      { key: 'extra', label: 'extra', text: '{\n  "a": 1\n}' },
      { key: 'tags', label: 'tags', text: 'red, blue' },
      { key: 'title', label: 'title', text: 'Hello' },
      { key: 'title_i18n_de', label: 'title (de)', text: 'Hallo' },
      { key: 'visible', label: 'visible', text: 'false' },
    ]);
  });

  it('names what links, references and assets point to, and says when it was deleted', () => {
    const data = {
      _id: 'b',
      _schema: 'banner',
      a: { kind: 'link', type: 'url', target: '_self', uri: 'https://localess.org' },
      b: { kind: 'link', type: 'content', target: '_self', uri: 'doc-1' },
      c: [
        { kind: 'reference', uri: 'doc-1' },
        { kind: 'reference', uri: 'gone' },
      ],
      d: { kind: 'asset', uri: 'file-1' },
      e: { kind: 'asset', uri: 'gone' },
    } as unknown as ContentData;

    expect(storedEntries(data, { contentById, assetFileById }).map(it => it.text)).toEqual([
      'Link to https://localess.org',
      'Link to Home (en/home)',
      'Reference to Home (en/home)\nReference to a deleted document (gone)',
      'File logo.png',
      'A deleted file (gone)',
    ]);
  });

  it('lists the blocks it holds, to open', () => {
    const child = { _id: 'c', _schema: 'card' };
    const data = { _id: 'b', _schema: 'banner', one: child, many: [child, { _id: 'd', _schema: 'gone' }] } as unknown as ContentData;

    expect(storedEntries(data, { contentById })).toEqual([
      { key: 'many', label: 'many', blocks: [child, { _id: 'd', _schema: 'gone' }] },
      { key: 'one', label: 'one', blocks: [child] },
    ]);
  });
});
