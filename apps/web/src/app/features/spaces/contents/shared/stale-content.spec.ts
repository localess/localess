import { ContentData, Schema, SchemaField, SchemaFieldKind, SchemaType } from '@localess/shared';
import { describe, expect, it } from 'vitest';

import { findStaleValues, liveValue, StaleTargets, staleParts } from './stale-content';

const field = (name: string, kind: SchemaFieldKind, extra: object = {}) => ({ name, kind, ...extra }) as unknown as SchemaField;

const colors = { id: 'colors', name: 'colors', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] } as unknown as Schema;
const hero = { id: 'hero', name: 'hero', type: SchemaType.NODE, fields: [field('cta', SchemaFieldKind.LINK)] } as unknown as Schema;
const card = { id: 'card', name: 'card', type: SchemaType.NODE, fields: [] } as unknown as Schema;
const page = {
  id: 'page',
  name: 'page',
  type: SchemaType.ROOT,
  fields: [
    field('color', SchemaFieldKind.OPTION, { source: 'colors', translatable: true }),
    field('tags', SchemaFieldKind.OPTIONS, { source: 'colors' }),
    field('related', SchemaFieldKind.REFERENCES),
    field('image', SchemaFieldKind.ASSET),
    field('body', SchemaFieldKind.SCHEMAS, { schemas: ['hero'] }),
  ],
} as unknown as Schema;

const targets: StaleTargets = {
  schemas: new Map([colors, hero, card, page].map(it => [it.name, it])),
  documentExists: id => id === 'doc-1',
  assetExists: id => id === 'file-1',
};

describe('staleParts / liveValue', () => {
  it('finds the option values the enum no longer has', () => {
    const tags = field('tags', SchemaFieldKind.OPTIONS, { source: 'colors' });
    expect(staleParts(tags, ['red', 'green'], targets)).toEqual([{ reason: 'option-removed', target: 'green' }]);
    expect(liveValue(tags, ['red', 'green'], targets)).toEqual(['red']);
    expect(liveValue(tags, ['green'], targets)).toEqual([]);
    expect(liveValue(field('color', SchemaFieldKind.OPTION, { source: 'colors' }), 'green', targets)).toBeUndefined();
  });

  it('finds references, links and assets to deleted documents and files', () => {
    const references = field('related', SchemaFieldKind.REFERENCES);
    const value = [
      { kind: 'reference', uri: 'doc-1' },
      { kind: 'reference', uri: 'gone' },
    ];
    expect(staleParts(references, value, targets)).toEqual([{ reason: 'document-deleted', target: 'gone' }]);
    expect(liveValue(references, value, targets)).toEqual([value[0]]);

    const link = field('cta', SchemaFieldKind.LINK);
    expect(liveValue(link, { kind: 'link', type: 'content', target: '_self', uri: 'gone' }, targets)).toBeUndefined();
    expect(staleParts(link, { kind: 'link', type: 'url', target: '_self', uri: 'https://x.org' }, targets)).toEqual([]);

    const image = field('image', SchemaFieldKind.ASSET);
    expect(staleParts(image, { kind: 'asset', uri: 'gone' }, targets)).toEqual([{ reason: 'asset-deleted', target: 'gone' }]);
  });

  it('counts no document or file as deleted before their lists arrived', () => {
    const notLoaded: StaleTargets = { schemas: targets.schemas };
    expect(staleParts(field('r', SchemaFieldKind.REFERENCE), { kind: 'reference', uri: 'gone' }, notLoaded)).toEqual([]);
    expect(staleParts(field('a', SchemaFieldKind.ASSETS), [{ kind: 'asset', uri: 'gone' }], notLoaded)).toEqual([]);
  });

  it('tells a block of a deleted schema from one its field no longer lists', () => {
    const body = field('body', SchemaFieldKind.SCHEMAS, { schemas: ['hero'] });
    const blocks = [
      { _id: 'a', _schema: 'hero' },
      { _id: 'b', _schema: 'card' },
      { _id: 'c', _schema: 'banner' },
    ];
    expect(staleParts(body, blocks, targets)).toEqual([
      { reason: 'schema-unlisted', target: 'card' },
      { reason: 'schema-deleted', target: 'banner' },
    ]);
    expect(liveValue(body, blocks, targets)).toEqual([blocks[0]]);
  });
});

describe('findStaleValues', () => {
  it('finds them in every locale and in every listed block, but not inside a stale block', () => {
    const content: ContentData = {
      _id: 'root',
      _schema: 'page',
      color: 'red',
      color_i18n_de: 'green',
      related: [{ kind: 'reference', uri: 'gone' }],
      image: { kind: 'asset', uri: 'file-1' },
      body: [
        { _id: 'h', _schema: 'hero', cta: { kind: 'link', type: 'content', target: '_self', uri: 'gone-too' } },
        { _id: 'c', _schema: 'card', cta: { kind: 'link', type: 'content', target: '_self', uri: 'not-counted' } },
      ],
    };

    expect(findStaleValues(content, targets)).toEqual([
      { contentId: 'root', fieldName: 'color', key: 'color_i18n_de', reason: 'option-removed', target: 'green' },
      { contentId: 'root', fieldName: 'related', key: 'related', reason: 'document-deleted', target: 'gone' },
      { contentId: 'root', fieldName: 'body', key: 'body', reason: 'schema-unlisted', target: 'card' },
      { contentId: 'h', fieldName: 'cta', key: 'cta', reason: 'document-deleted', target: 'gone-too' },
    ]);
  });
});
