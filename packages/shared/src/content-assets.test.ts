import { describe, expect, it } from 'vitest';

import { assetIdsIn, replaceAsset, shownAssets } from './content-assets.js';
import type { ContentData } from './models/content.model.js';
import { type Schema, type SchemaField, SchemaFieldKind, SchemaType } from './models/schema.model.js';

const schema = (name: string, type: SchemaType, fields: SchemaField[] = []) => ({ id: name, name, type, fields }) as unknown as Schema;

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
    [...shownAssets({ _id: 'p', _schema: root, ...fields }, schemas, ['en', 'de']).keys()].sort();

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

  it('names a field that shows each, and takes another address than any', () => {
    const fields = {
      image_i18n_de: asset('a'),
      body: [{ _id: 'c1', _schema: 'card', image: asset('b') }],
      notes: '![](/spaces/s/assets/c)',
    };
    const found = shownAssets(
      { _id: 'p', _schema: 'page', ...fields } as unknown as ContentData,
      schemas,
      ['de'],
      /\/spaces\/other\/assets\/(\w+)/g,
    );
    expect([...found].map(([id, field]) => [id, field?.name])).toEqual([
      ['a', 'image'],
      ['b', 'image'],
    ]);
  });
});

describe('assetIdsIn', () => {
  it('finds every id, at any depth, whatever the editor shows', () => {
    const value = { a: [{ kind: 'asset', uri: 'x' }], b: { c: 'see /assets/y?w=1 and /assets/z' }, d: { kind: 'asset', uri: '' }, e: null };
    expect([...assetIdsIn(value)].sort()).toEqual(['x', 'y', 'z']);
    expect([...assetIdsIn(undefined)]).toEqual([]);
  });
});

describe('replaceAsset', () => {
  const by = {
    replaces: (id: string) => id === 'old' || id === 'legacy',
    id: 'new',
    isReplacement: (id: string) => id === 'new' || id === 'NEW',
    altBefore: 'A [red] car (1.0\\2)',
    alt: 'A blue\ncar',
  };
  const asset = (uri: string) => ({ kind: 'asset', uri });
  const image = (uri: string, alt: string | null) => ({ type: 'image', attrs: { asset: asset(uri), alt } });

  it('replaces values and addresses at any depth, under either id, and nothing else', () => {
    const before = {
      _id: 'old',
      image: asset('old'),
      gallery: [asset('other'), asset('legacy')],
      body: [{ _id: 'b', link: { kind: 'link', type: 'url', uri: 'https://x.io/api/cdn/v1/spaces/s/assets/old/download?a=1' } }],
      text: 'old and /assets/old-er, /assets/legacy',
      none: null,
      count: 3,
    };
    const after = replaceAsset(before, by);
    expect(after).toEqual({
      _id: 'old',
      image: asset('new'),
      gallery: [asset('other'), asset('new')],
      body: [{ _id: 'b', link: { kind: 'link', type: 'url', uri: 'https://x.io/api/cdn/v1/spaces/s/assets/new/download?a=1' } }],
      text: 'old and /assets/old-er, /assets/new',
      none: null,
      count: 3,
    });
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(before.image.uri).toBe('old');
  });

  it("gives a rich text image the new file's alt text where it had the old one's; one written for the document stays", () => {
    expect(
      replaceAsset(
        [image('old', 'A [red] car (1.0\\2)'), image('old', 'Ours'), image('old', null), image('other', 'A [red] car (1.0\\2)')],
        by,
      ),
    ).toEqual([image('new', 'A blue\ncar'), image('new', 'Ours'), image('new', null), image('other', 'A [red] car (1.0\\2)')]);
    expect(replaceAsset(image('old', 'A [red] car (1.0\\2)'), { ...by, alt: undefined })).toEqual(image('new', null));
    expect(replaceAsset(image('old', ''), { ...by, altBefore: null })).toEqual(image('new', ''));
  });

  it('does the same in Markdown, where the alt text is escaped and on one line', () => {
    const before =
      '![A \\[red\\] car (1.0\\2)](/assets/old?w=2) ![Ours](/assets/old) ![A \\[red\\] car (1.0\\2)](/assets/other) [a](/assets/old "t")';
    expect(replaceAsset(before, by)).toBe(
      '![A blue car](/assets/new?w=2) ![Ours](/assets/new) ![A \\[red\\] car (1.0\\2)](/assets/other) [a](/assets/new "t")',
    );
  });

  it("leaves a block's own text alone, whatever its fields are called", () => {
    const block = { _id: 'b', _schema: 'card', asset: asset('old'), alt: by.altBefore, type: 'image', attrs: image('old', 'Ours') };
    expect(replaceAsset(block, by)).toEqual({ ...block, asset: asset('new'), attrs: image('new', 'Ours') });
    const named = { _id: 'b', _schema: 'card', type: 'image', attrs: { asset: asset('old'), alt: by.altBefore } };
    expect(replaceAsset(named, by)).toEqual({ ...named, attrs: { asset: asset('new'), alt: by.altBefore } });
  });

  it('keeps the new file once in a list that held both, where the first was; other lists and repeats stay', () => {
    const replace = (...uris: string[]) => replaceAsset(uris.map(asset), by).map(it => it.uri);
    expect(replace('a', 'old', 'b', 'new')).toEqual(['a', 'new', 'b']);
    expect(replace('NEW', 'a', 'legacy', 'old', 'a')).toEqual(['NEW', 'a', 'a']);
    expect(replace('new', 'new', 'a')).toEqual(['new', 'new', 'a']);
    expect(replaceAsset([image('old', null), image('new', null)], by)).toHaveLength(2);
  });

  it('reads any text once: unclosed images and addresses do not slow it down', () => {
    const before = performance.now();
    for (const text of ['!['.repeat(500_000), `![a](/assets/old${'/assets/x'.repeat(100_000)}`, '![A '.repeat(250_000)])
      replaceAsset(text, by);
    expect(performance.now() - before).toBeLessThan(1_000);
  });

  it('goes as deep as JSON does', () => {
    const nested = (depth: number) => {
      let value: unknown = asset('old');
      for (let i = 0; i < depth; i++) value = { body: [value] };
      return value;
    };
    const fits = (depth: number) => {
      try {
        return !!JSON.stringify(nested(depth));
      } catch {
        return false;
      }
    };
    let depth = 500;
    while (fits(depth + 100)) depth += 100;
    expect(JSON.stringify(replaceAsset(nested(depth), by))).toContain('"uri":"new"');
  });
});
