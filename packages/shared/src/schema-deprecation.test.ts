import { describe, expect, it } from 'vitest';

import { type Schema, type SchemaExport } from './models/schema.model.js';
import { collectDeprecations, hasDeprecation } from './schema-deprecation.js';

const deprecated = true;
const byName = (...schemas: object[]) => new Map((schemas as SchemaExport[]).map(it => [it.id, { ...it, name: it.id } as Schema]));

const schemas = byName(
  { id: 'old', type: 'root', deprecated, fields: [{ name: 'title', kind: 'text' }] },
  {
    id: 'page',
    type: 'root',
    fields: [
      { name: 'title', kind: 'text' },
      { name: 'teaser', kind: 'text', translatable: true, deprecated },
      { name: 'color', kind: 'option', source: 'colors', deprecated },
      { name: 'tint', kind: 'option', source: 'colors' },
      { name: 'body', kind: 'schemas', schemas: ['banner', 'card'] },
      { name: 'aside', kind: 'schemas', schemas: ['banner'], deprecated },
    ],
  },
  {
    id: 'card',
    type: 'node',
    fields: [
      { name: 'text', kind: 'text', deprecated },
      { name: 'body', kind: 'schema', schemas: ['banner', 'card'] },
    ],
  },
  { id: 'banner', type: 'node', deprecated, fields: [{ name: 'body', kind: 'schema', schemas: ['banner'] }] },
  { id: 'unused', type: 'node', deprecated },
  {
    id: 'colors',
    type: 'enum',
    values: [
      { name: 'Red', value: 'red' },
      { name: 'Blue', value: 'blue', deprecated },
      { name: 'Green', value: 'green', deprecated },
    ],
  },
  { id: 'sizes', type: 'enum', deprecated },
);

function count(documents: object[], documentsOf = new Map<string, number>()) {
  const deprecations = collectDeprecations(schemas, ['en', 'de']);
  for (const it of documents) deprecations.add({ _id: 'x', _schema: 'page', ...it });
  return new Map(deprecations.result(documentsOf).map(({ schema, ...it }) => [schema, it]));
}
const block = (_schema: string, data: object = {}) => ({ _id: 'b', _schema, ...data });

describe('collectDeprecations', () => {
  it('answers each schema with something deprecated, in byte order, at zero without documents', () => {
    const counted = count([]);
    expect([...counted.keys()]).toEqual(['banner', 'card', 'colors', 'old', 'page', 'sizes', 'unused']);
    expect(counted.get('unused')).toEqual({ usage: { documents: 0, fields: 0 }, fields: [], values: [] });
    // Not deprecated itself: no usage.
    expect(counted.get('card')).toEqual({ fields: [{ name: 'text', documents: 0 }], values: [] });
  });

  it('counts the documents of a ROOT as given, and the fields of other schemas that name one', () => {
    const counted = count([], new Map([['old', 4]]));
    expect(counted.get('old')?.usage).toEqual({ documents: 4, fields: 0 });
    // Three of `page` and `card`; its own field goes with it.
    expect(counted.get('banner')?.usage).toEqual({ documents: 0, fields: 3 });
    expect(counted.get('sizes')?.usage).toEqual({ documents: 0, fields: 0 });
  });

  it('counts a document once for a field, in whichever locale it has a value, and not for an empty one', () => {
    const counted = count([
      { teaser: 'A', teaser_i18n_de: 'B' },
      { teaser_i18n_de: 'B' },
      { teaser: '' },
      { teaser_i18n_fr: 'no locale of the space' },
    ]);
    expect(counted.get('page')?.fields).toEqual([
      { name: 'teaser', documents: 2 },
      { name: 'color', documents: 0 },
      { name: 'aside', documents: 0 },
    ]);
  });

  it('counts the blocks of a NODE at any depth, one document once', () => {
    const nested = { body: [block('card', { body: block('card', { body: block('banner') }) }), block('banner')] };
    const counted = count([nested, { aside: [block('banner')] }, { body: [block('card')] }]);
    expect(counted.get('banner')?.usage?.documents).toBe(2);
  });

  it('counts a value of an enum under the enum, in a deprecated field too, and inside blocks of one', () => {
    const counted = count([
      { color: 'blue' },
      { tint: 'blue', color: 'blue' },
      { tint: 'red', color: 'green' },
      { aside: [block('banner')], body: [block('card', { text: 'x' })] },
    ]);
    expect(counted.get('colors')?.values).toEqual([
      { value: 'blue', documents: 2 },
      { value: 'green', documents: 1 },
    ]);
    expect(counted.get('page')?.fields.find(it => it.name === 'color')?.documents).toBe(3);
    expect(counted.get('card')?.fields).toEqual([{ name: 'text', documents: 1 }]);
  });

  it('names only the schemas a document has to hold to count', () => {
    expect(collectDeprecations(schemas, ['en']).names.sort()).toEqual(['banner', 'card', 'page', 'unused']);
    expect(collectDeprecations(byName({ id: 'page', type: 'root', fields: [{ name: 'title', kind: 'text' }] }), ['en']).names).toEqual([]);
  });
});

describe('hasDeprecation', () => {
  it('finds one of the schema, a field and a value', () => {
    expect([...schemas.values()].filter(hasDeprecation).map(it => it.name)).toEqual([
      'old',
      'page',
      'card',
      'banner',
      'unused',
      'colors',
      'sizes',
    ]);
    expect(hasDeprecation(byName({ id: 'a', type: 'enum' }).get('a')!)).toBe(false);
  });
});
