import { describe, expect, it } from 'vitest';

import { extractContent, holdsBlockOf, isEmptyPointer, isEmptyRichText, listedOptionValue, shownAssets } from './content.js';
import type { ContentData } from './models/content.model.js';
import { type Schema, type SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';

const schema = (name: string, type: SchemaType, fields: SchemaField[] = []) => ({ id: name, name, type, fields }) as unknown as Schema;

const schemas = new Map<string, Schema>([
  [
    'page',
    schema('page', SchemaType.ROOT, [
      { name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['hero'] },
      { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero', 'card'] },
    ]),
  ],
  ['hero', schema('hero', SchemaType.NODE, [{ name: 'title', kind: SchemaFieldKind.TEXT }])],
  ['card', schema('card', SchemaType.NODE, [{ name: 'items', kind: SchemaFieldKind.SCHEMAS, schemas: ['hero'] }])],
  ['banner', schema('banner', SchemaType.NODE, [{ name: 'title', kind: SchemaFieldKind.TEXT }])],
  ['other', schema('other', SchemaType.ROOT)],
]);

/** A page whose fields hold blocks of a listed NODE, of an unlisted one (`banner`), of a deleted one and of a ROOT. */
const page = (): ContentData => ({
  _id: 'p',
  _schema: 'page',
  hero: { _id: 'b1', _schema: 'banner', title: 'Unlisted' },
  body: [
    { _id: 'h1', _schema: 'hero', title: 'Listed' },
    { _id: 'g1', _schema: 'gone', title: 'Deleted' },
    { _id: 'o1', _schema: 'other' },
    {
      _id: 'c1',
      _schema: 'card',
      items: [
        { _id: 'h2', _schema: 'hero', title: 'Nested' },
        { _id: 'c2', _schema: 'card' },
      ],
    },
  ],
});

describe('extractContent: blocks a field lists', () => {
  it('serves the blocks of the NODEs the field lists, at every depth, and leaves out the others', () => {
    expect(extractContent(page(), schemas, 'default')).toEqual({
      _id: 'p',
      _schema: 'page',
      body: [
        { _id: 'h1', _schema: 'hero', title: 'Listed' },
        { _id: 'c1', _schema: 'card', items: [{ _id: 'h2', _schema: 'hero', title: 'Nested' }] },
      ],
    });
  });
  it('reads the legacy schema key of a block saved before _schema', () => {
    const content: ContentData = { _id: 'p', _schema: 'page', hero: { _id: 'h1', schema: 'hero', title: 'Old' } as unknown as ContentData };

    expect(extractContent(content, schemas, 'default')['hero']).toEqual({ _id: 'h1', _schema: 'hero', title: 'Old' });
  });
});

const optionSchemas = new Map<string, Schema>([
  [
    'product',
    schema('product', SchemaType.ROOT, [
      { name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors', translatable: true },
      { name: 'sizes', kind: SchemaFieldKind.OPTIONS, source: 'sizes' },
      { name: 'legacy', kind: SchemaFieldKind.OPTION, source: 'deleted-enum' },
      { name: 'variant', kind: SchemaFieldKind.SCHEMA, schemas: ['variant'] },
    ]),
  ],
  ['variant', schema('variant', SchemaType.NODE, [{ name: 'color', kind: SchemaFieldKind.OPTION, source: 'colors' }])],
  [
    'colors',
    {
      id: 'colors',
      name: 'colors',
      type: SchemaType.ENUM,
      values: [
        { name: 'Red', value: 'red' },
        { name: 'Blue', value: 'blue' },
      ],
    } as unknown as Schema,
  ],
  [
    'sizes',
    {
      id: 'sizes',
      name: 'sizes',
      type: SchemaType.ENUM,
      values: [
        { name: 'Small', value: 's' },
        { name: 'Large', value: 'l' },
      ],
    } as unknown as Schema,
  ],
]);

/** A product holding values its enums no longer have (`green`, `m`, `xl`), next to values they still have. */
const product = (): ContentData => ({
  _id: 'p',
  _schema: 'product',
  color: 'red',
  color_i18n_de: 'green',
  color_i18n_fr: 'blue',
  sizes: ['s', 'm', 'l'],
  legacy: 'anything',
  variant: { _id: 'v', _schema: 'variant', color: 'green' },
});

describe('holdsBlockOf', () => {
  const holds = (fields: Record<string, unknown>, name: string, root = 'page') =>
    holdsBlockOf({ _id: 'p', _schema: root, ...fields }, name, schemas);
  const banner = { _id: 'b1', _schema: 'banner' };

  it('finds a block its field lists, and one it no longer lists', () => {
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero' }] }, 'hero')).toBe(true);
    expect(holds({ hero: banner }, 'banner')).toBe(true);
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero' }, banner] }, 'banner')).toBe(true);
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero' }] }, 'banner')).toBe(false);
  });

  it('finds one inside other blocks, listed or not, and inside a block of a deleted schema', () => {
    expect(holds({ body: [{ _id: 'c1', _schema: 'card', items: [banner] }] }, 'banner')).toBe(true);
    expect(holds({ hero: { _id: 'c1', _schema: 'card', items: [banner] } }, 'banner')).toBe(true);
    expect(holds({ body: [{ _id: 'g1', _schema: 'gone', whatever: [banner] }] }, 'banner')).toBe(true);
    expect(holds({ body: [{ _id: 'g1', _schema: 'gone', whatever: banner }] }, 'banner')).toBe(true);
  });

  it('finds one in a document whose own schema is gone', () => {
    expect(holds({ whatever: [banner] }, 'banner', 'gone')).toBe(true);
  });

  it('does not count one the editor does not show: under a key that is no block field of the schema', () => {
    expect(holds({ removed: [banner] }, 'banner')).toBe(false);
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero', title: banner }] }, 'banner')).toBe(false);
    // A list under a field of one block, and one block under a field of a list, as after a change of the field's kind.
    expect(holds({ hero: [banner] }, 'banner')).toBe(false);
    expect(holds({ body: banner }, 'banner')).toBe(false);
  });

  it('does not take the content itself, or a value that only looks like the name, for a block', () => {
    expect(holds({}, 'page')).toBe(false);
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero', title: 'banner' }] }, 'banner')).toBe(false);
    // `schema` as a field of a block that has its `_schema`.
    expect(holds({ body: [{ _id: 'h1', _schema: 'hero', schema: 'banner' }] }, 'banner')).toBe(false);
  });

  it('reads the legacy schema key of a block saved before _schema', () => {
    expect(holds({ body: [{ _id: 'b1', schema: 'banner' }] }, 'banner')).toBe(true);
  });

  it('walks blocks nested thousands of levels deep', () => {
    let block: Record<string, unknown> = { ...banner };
    for (let i = 0; i < 20_000; i++) block = { _id: `c${i}`, _schema: 'card', items: [block] };

    expect(holds({ body: [block] }, 'banner')).toBe(true);
  });
});

describe('listedOptionValue', () => {
  const [color, sizes] = (optionSchemas.get('product') as unknown as { fields: SchemaField[] }).fields;

  it('keeps an option its enum has, and leaves out one it no longer has', () => {
    expect(listedOptionValue(color, 'red', optionSchemas)).toBe('red');
    expect(listedOptionValue(color, 'green', optionSchemas)).toBeUndefined();
    expect(listedOptionValue(color, 42, optionSchemas)).toBeUndefined();
  });

  it('keeps the listed values of a list, an empty list as it is, and has none when every value is gone', () => {
    expect(listedOptionValue(sizes, ['s', 'm', 'l'], optionSchemas)).toEqual(['s', 'l']);
    expect(listedOptionValue(sizes, [], optionSchemas)).toEqual([]);
    expect(listedOptionValue(sizes, ['m', 'xl'], optionSchemas)).toBeUndefined();
    expect(listedOptionValue(sizes, 'not a list', optionSchemas)).toBeUndefined();
  });

  it('keeps every value when the enum is unknown, and any other field as it is', () => {
    expect(listedOptionValue({ name: 'x', kind: SchemaFieldKind.OPTION, source: 'gone' }, 'anything', optionSchemas)).toBe('anything');
    expect(listedOptionValue({ name: 'x', kind: SchemaFieldKind.TEXT }, 'green', optionSchemas)).toBe('green');
  });
});

describe('extractContent: option values an enum no longer has', () => {
  it('leaves them out, and a translation left with none falls back to the default value', () => {
    expect(extractContent(product(), optionSchemas, 'de')).toMatchObject({
      color: 'red',
      sizes: ['s', 'l'],
      legacy: 'anything',
      variant: { color: undefined },
    });
    expect(extractContent(product(), optionSchemas, 'fr').color).toBe('blue');
  });
});

describe('links, references and assets that point nowhere', () => {
  const pointerSchemas = new Map<string, Schema>([
    [
      'page',
      schema('page', SchemaType.ROOT, [
        { name: 'link', kind: SchemaFieldKind.LINK, translatable: true },
        { name: 'ref', kind: SchemaFieldKind.REFERENCE },
        { name: 'asset', kind: SchemaFieldKind.ASSET },
      ]),
    ],
  ]);
  const link = { kind: 'link', type: 'url', target: '_self', uri: 'https://localess.org' };

  it('are no value', () => {
    const [linkField, refField] = (pointerSchemas.get('page') as unknown as { fields: SchemaField[] }).fields;
    expect(isEmptyPointer(linkField, { ...link, uri: null })).toBe(true);
    expect(isEmptyPointer(refField, { kind: null, uri: null })).toBe(true);
    expect(isEmptyPointer(refField, { kind: 'reference', uri: '' })).toBe(true);
    expect(isEmptyPointer(linkField, link)).toBe(false);
    expect(isEmptyPointer(linkField, undefined)).toBe(false);
    expect(isEmptyPointer({ name: 'title', kind: SchemaFieldKind.TEXT }, { uri: null })).toBe(false);
  });

  it('are not served, and a translation that points nowhere falls back to the default value', () => {
    const content = {
      _id: 'p',
      _schema: 'page',
      link,
      link_i18n_de: { ...link, uri: null },
      ref: { kind: null, uri: null },
      asset: { uri: null, kind: null },
    } as unknown as ContentData;

    expect(extractContent(content, pointerSchemas, 'de')).toEqual({ _id: 'p', _schema: 'page', link, ref: undefined, asset: undefined });
  });
});

describe('isEmptyRichText', () => {
  const doc = (...content: unknown[]) => ({ type: 'doc', content });

  it('takes a document of empty paragraphs as empty, and one with text or an image as content', () => {
    for (const value of [undefined, null, '', { type: 'doc' }, doc(), doc({ type: 'paragraph' }, { type: 'paragraph', content: [] })])
      expect(isEmptyRichText(value)).toBe(true);
    expect(isEmptyRichText(doc({ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }))).toBe(false);
    expect(isEmptyRichText(doc({ type: 'image', attrs: { src: 'a.png' } }))).toBe(false);
  });

  it('takes a value from before the field was rich text as content', () => {
    for (const value of ['Hi', 0, false, { kind: 'LINK', uri: 'a' }, [{ kind: 'ASSET', uri: 'a' }]])
      expect(isEmptyRichText(value)).toBe(false);
  });
});

describe('shownAssets', () => {
  const schemas = new Map<string, Schema>([
    [
      'page',
      schema('page', SchemaType.ROOT, [
        { name: 'image', kind: SchemaFieldKind.ASSET, translatable: true },
        { name: 'logo', kind: SchemaFieldKind.ASSET },
        { name: 'gallery', kind: SchemaFieldKind.ASSETS },
        { name: 'text', kind: SchemaFieldKind.RICH_TEXT },
        { name: 'notes', kind: SchemaFieldKind.MARKDOWN },
        { name: 'link', kind: SchemaFieldKind.LINK },
        { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] },
      ]),
    ],
    ['card', schema('card', SchemaType.NODE, [{ name: 'image', kind: SchemaFieldKind.ASSET }])],
  ]);
  const asset = (uri: string) => ({ kind: 'asset', uri });
  const shown = (fields: Record<string, unknown>, root = 'page') =>
    [...shownAssets({ _id: 'p', _schema: root, ...fields }, schemas, ['en', 'de'])].sort();

  it('finds them in Asset and Assets fields, in the translations of the locales, and in blocks', () => {
    expect(shown({ image: asset('a'), image_i18n_de: asset('b'), gallery: [asset('c'), asset('d'), asset('c')] })).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(shown({ body: [{ _id: 'c1', _schema: 'card', image: asset('a') }] })).toEqual(['a']);
  });

  it('finds the images of a rich text, and the addresses in Markdown, links and texts', () => {
    const url = (id: string) => `https://cms.example.com/api/cdn/v1/spaces/s/assets/${id}`;
    const image = { type: 'image', attrs: { asset: asset('a') } };
    const linked = { type: 'text', text: 'PDF', marks: [{ type: 'link', attrs: { href: `${url('b')}/download` } }] };
    expect(shown({ text: { type: 'doc', content: [{ type: 'paragraph', content: [image, linked] }] } })).toEqual(['a', 'b']);
    expect(shown({ notes: `![One](${url('c')}?w=200) and ![Two](${url('d')})` })).toEqual(['c', 'd']);
    expect(shown({ link: { kind: 'link', type: 'url', target: '_blank', uri: url('e') } })).toEqual(['e']);
  });

  it('does not count what the editor does not show, an empty field, or a bare id', () => {
    const card = { _id: 'c1', _schema: 'card', removed: asset('a') };
    expect(shown({ removed: asset('a'), body: [card] })).toEqual([]);
    expect(shown({ image_i18n_fr: asset('a'), logo_i18n_de: asset('a') })).toEqual([]);
    expect(shown({ image: { kind: 'asset' }, logo: asset(''), notes: 'a', gallery: undefined })).toEqual([]);
  });

  it('counts everything in a document or block whose schema is gone', () => {
    expect(shown({ whatever: [asset('a')] }, 'gone')).toEqual(['a']);
    expect(shown({ body: [{ _id: 'g', _schema: 'gone', whatever: { deep: asset('a') } }] })).toEqual(['a']);
  });
});
