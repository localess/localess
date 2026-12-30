import { describe, expect, it } from 'vitest';

import type { ContentData } from './models/content.model.js';
import { type Schema, type SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';
import { fieldLosses, lossesIn } from './schema-loss.js';

const text = (name: string, translatable = false) => ({ name, kind: SchemaFieldKind.TEXT, translatable }) as SchemaField;
const block = (name: string, schemas?: string[]) => ({ name, kind: SchemaFieldKind.SCHEMA, schemas }) as SchemaField;
const blocks = (name: string, schemas?: string[]) => ({ name, kind: SchemaFieldKind.SCHEMAS, schemas }) as SchemaField;

describe('fieldLosses', () => {
  const removed = (field: string) => ({ reason: 'field-removed', field });
  const changed = (field: string) => ({ reason: 'kind-changed', field });
  const unlisted = (field: string, schema: string) => ({ reason: 'schema-unlisted', field, schema });

  it('finds none in the same fields, reordered, or with a field, a schema or settings added', () => {
    const before = [text('title'), blocks('body', ['card', 'banner'])];
    const after = [blocks('body', ['banner', 'new', 'card']), { ...text('title', true), required: true }, text('new')] as SchemaField[];

    expect(fieldLosses(before, before)).toEqual([]);
    expect(fieldLosses(before, after)).toEqual([]);
  });

  it('finds a deleted field, a renamed one, and every one when none is left', () => {
    expect(fieldLosses([text('title'), blocks('body', ['card'])], [text('title')])).toEqual([removed('body')]);
    expect(fieldLosses([text('title')], [text('headline')])).toEqual([removed('title')]);
    expect(fieldLosses([text('title'), text('lead')], [])).toEqual([removed('title'), removed('lead')]);
  });

  it('finds each schema a block field no longer lists', () => {
    expect(fieldLosses([blocks('body', ['a', 'b', 'c']), block('hero', ['a'])], [blocks('body', ['b']), block('hero')])).toEqual([
      unlisted('body', 'a'),
      unlisted('body', 'c'),
      unlisted('hero', 'a'),
    ]);
  });

  it('finds a field changed between a value, a block and a list, not between two kinds of value', () => {
    expect(fieldLosses([block('x', ['a'])], [blocks('x', ['a'])])).toEqual([changed('x')]);
    expect(fieldLosses([blocks('x', ['a'])], [text('x')])).toEqual([changed('x')]);
    expect(fieldLosses([text('x')], [blocks('x', ['a'])])).toEqual([changed('x')]);
    expect(fieldLosses([text('x')], [{ name: 'x', kind: SchemaFieldKind.MARKDOWN }])).toEqual([]);
  });
});

describe('lossesIn', () => {
  const schema = (name: string, type: SchemaType, fields: SchemaField[]) => ({ id: name, name, type, fields }) as unknown as Schema;
  const pageFields = [
    text('title', true),
    text('code'),
    { name: 'cover', kind: SchemaFieldKind.ASSET } as SchemaField,
    { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' } as SchemaField,
    block('hero', ['banner']),
    blocks('body', ['card', 'banner']),
    blocks('aside', ['banner']),
  ];
  const schemas = new Map(
    [
      schema('page', SchemaType.ROOT, pageFields),
      schema('card', SchemaType.NODE, [text('heading'), blocks('items', ['card', 'banner'])]),
      schema('banner', SchemaType.NODE, [text('claim')]),
      { id: 'colors', name: 'colors', type: SchemaType.ENUM, values: [{ name: 'Red', value: 'red' }] } as unknown as Schema,
    ].map(it => [it.name, it]),
  );
  const banner = { _id: 'b', _schema: 'banner', claim: 'New' };
  const card = (fields: Record<string, unknown> = {}) => ({ _id: 'c', _schema: 'card', ...fields });
  const page = (fields: Record<string, unknown>) => ({ _id: 'p', _schema: 'page', ...fields }) as ContentData;

  /** The lost fields of `name` when `field` is deleted. */
  const loses = (content: ContentData, field: string, name = 'page') =>
    lossesIn(content, name, [{ reason: 'field-removed', field }], schemas).length === 1;

  it('finds the value of a lost field, in the default locale or another', () => {
    expect(loses(page({ title: 'Home' }), 'title')).toBe(true);
    expect(loses(page({ title_i18n_de: 'Start' }), 'title')).toBe(true);
    expect(loses(page({ code: 0 }), 'code')).toBe(true);
    expect(loses(page({ code: false }), 'code')).toBe(true);
  });

  it('does not count a field without a value, or with one that is not served', () => {
    for (const value of [undefined, null, '', []]) expect(loses(page({ title: value, title_i18n_de: value }), 'title')).toBe(false);
    // `code` is not translatable: its locales are not served.
    expect(loses(page({ code_i18n_de: 'x' }), 'code')).toBe(false);
    expect(loses(page({ cover: { kind: 'ASSET', uri: '' } }), 'cover')).toBe(false);
    expect(loses(page({ cover: { kind: 'ASSET', uri: 'a' } }), 'cover')).toBe(true);
    expect(loses(page({ color: 'green' }), 'color')).toBe(false);
    expect(loses(page({ color: 'red' }), 'color')).toBe(true);
    expect(loses(page({ title: 'Home' }), 'code')).toBe(false);
  });

  it('finds the blocks of a lost block field, only those served', () => {
    expect(loses(page({ hero: banner }), 'hero')).toBe(true);
    expect(loses(page({ body: [banner] }), 'body')).toBe(true);
    expect(loses(page({ body: [] }), 'body')).toBe(false);
    // Not listed by the field, so not served today either; and one block where a list is served.
    expect(loses(page({ hero: card() }), 'hero')).toBe(false);
    expect(loses(page({ body: [{ _id: 'g', _schema: 'gone' }] }), 'body')).toBe(false);
    expect(loses(page({ body: banner }), 'body')).toBe(false);
  });

  it('finds the blocks of a schema taken off a list in that field only', () => {
    const loss = { reason: 'schema-unlisted', field: 'body', schema: 'banner' } as const;
    const found = (content: ContentData) => lossesIn(content, 'page', [loss], schemas);

    expect(found(page({ body: [card(), banner] }))).toEqual([loss]);
    expect(found(page({ body: [card()], aside: [banner], hero: banner }))).toEqual([]);
    // In a card's own list, which still allows it.
    expect(found(page({ body: [card({ items: [banner] })] }))).toEqual([]);
  });

  it('looks at blocks of the changed schema at any depth, along what is served', () => {
    expect(loses(page({ body: [card({ items: [card({ heading: 'Deep' })] })] }), 'heading', 'card')).toBe(true);
    expect(loses(page({ body: [card({ items: [card()] })] }), 'heading', 'card')).toBe(false);
    // Inside a block that is not served, or under a key the schema has no field for.
    expect(loses(page({ aside: [card({ heading: 'Hidden' })] }), 'heading', 'card')).toBe(false);
    expect(loses(page({ old: [card({ heading: 'Hidden' })] }), 'heading', 'card')).toBe(false);
  });

  it('reads the legacy schema key, and answers the losses in their order', () => {
    const losses = [
      { reason: 'schema-unlisted', field: 'body', schema: 'card' },
      { reason: 'field-removed', field: 'code' },
      { reason: 'field-removed', field: 'title' },
    ] as const;
    const content = page({ title: 'Home', body: [{ _id: 'c', schema: 'card' }] });

    expect(lossesIn(content, 'page', [...losses], schemas)).toEqual([losses[0], losses[2]]);
  });

  it('walks blocks nested thousands of levels deep', () => {
    let nested: Record<string, unknown> = card({ heading: 'Deep' });
    for (let i = 0; i < 20_000; i++) nested = card({ items: [nested] });

    expect(loses(page({ body: [nested] }), 'heading', 'card')).toBe(true);
  });
});
