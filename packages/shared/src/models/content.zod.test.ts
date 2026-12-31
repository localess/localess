import { describe, expect, it } from 'vitest';

import {
  zContentCountQuery,
  zContentCreate,
  zContentData,
  zContentDataUpdate,
  zContentPageable,
  zContentResolve,
  zContentUpdate,
} from './content.zod.js';

const root = { _id: 'r1', _schema: 'page' };
const link = { kind: 'link', type: 'url', target: '_self', uri: 'https://example.com' };
const reference = { kind: 'reference', uri: 'c1' };
const asset = { kind: 'asset', uri: 'a1' };
const richText = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks: [{ type: 'bold' }] }] }] };

const valid = (data: unknown) => zContentData.safeParse(data).success;
const issuePath = (data: unknown) => zContentData.safeParse(data).error?.issues[0]?.path.join('.');

describe('zContentData', () => {
  it('accepts every value shape the editor stores', () => {
    expect(
      valid({
        ...root,
        title: 'Hello',
        title_i18n_de: 'Hallo',
        count: 3,
        visible: true,
        color: '#ff0000',
        tags: ['a', 'b'],
        cta: link,
        author: reference,
        related: [reference, reference],
        hero: asset,
        gallery: [asset],
        body: richText,
        header: { _id: 'b1', _schema: 'hero', title: 'Nested' },
        blocks: [{ _id: 'b2', _schema: 'card', items: [{ _id: 'b3', _schema: 'card' }] }],
        empty: [],
      }),
    ).toBe(true);
  });

  it('requires the root and every block to carry `_id` and `_schema`', () => {
    expect(valid({ _id: 'r1' })).toBe(false);
    expect(valid({ _schema: 'page' })).toBe(false);
    expect(valid({ _id: '', _schema: 'page' })).toBe(false);
    expect(valid({ ...root, header: { _id: 'b1', title: 'no schema' } })).toBe(false);
    expect(valid({ ...root, blocks: [{ _schema: 'card' }] })).toBe(false);
  });

  it('refuses values of no known shape, naming where', () => {
    expect(issuePath({ ...root, nothing: null })).toBe('nothing');
    expect(valid({ ...root, mixed: ['a', 1] })).toBe(false);
    expect(valid({ ...root, odd: { foo: 1 } })).toBe(false);
    expect(valid({ ...root, nan: Number.NaN })).toBe(false);
    expect(valid({ ...root, deep: [{ _id: 'b1', _schema: 'card', bad: { foo: 1 } }] })).toBe(false);
  });

  it('tells a wrong value once, without what each shape says about it', () => {
    const error = zContentData.safeParse({ ...root, odd: { foo: 1 }, list: ['a', {}] }).error;
    expect(error?.issues).toEqual([
      { code: 'custom', path: ['odd'], message: 'Invalid input' },
      { code: 'custom', path: ['list'], message: 'Invalid input' },
    ]);
  });

  it('checks links, references and assets', () => {
    expect(valid({ ...root, cta: { ...link, uri: '' } })).toBe(false);
    expect(valid({ ...root, cta: { ...link, type: 'mail' } })).toBe(false);
    expect(valid({ ...root, cta: { ...link, target: undefined } })).toBe(false);
    expect(valid({ ...root, author: { kind: 'reference' } })).toBe(false);
    expect(valid({ ...root, gallery: [asset, { kind: 'asset', uri: '' }] })).toBe(false);
  });

  it('accepts rich text nodes with a type at every level', () => {
    expect(valid({ ...root, body: { type: 'doc' } })).toBe(true);
    expect(valid({ ...root, body: { type: 'doc', content: [{ text: 'no type' }] } })).toBe(false);
  });
});

describe('App API content requests', () => {
  it('refuse an unknown field (strict bodies), keeping the reference lists an older editor sends', () => {
    expect(zContentCreate.safeParse({ kind: 'folder', name: 'Blog', slug: 'blog', schema: 'page' }).success).toBe(false);
    expect(zContentCreate.safeParse({ kind: 'document', name: 'Home', slug: 'home', schema: 'page', data: {} }).success).toBe(false);
    expect(zContentUpdate.safeParse({ name: 'Home', parentSlug: '' }).success).toBe(false);
    expect(zContentDataUpdate.safeParse({ data: root, schema: 'page' }).success).toBe(false);
    expect(zContentCreate.safeParse({ kind: 'document', name: 'Home', slug: 'home', schema: 'page' }).success).toBe(true);
    expect(zContentUpdate.safeParse({ parentId: null }).success).toBe(true);
    expect(zContentDataUpdate.safeParse({ data: root, assets: [], links: [], references: [] }).success).toBe(true);
  });

  it('take a slug of up to 200 characters', () => {
    const folder = { kind: 'folder', name: 'Blog' };
    expect(zContentCreate.safeParse({ ...folder, slug: 's'.repeat(200) }).success).toBe(true);
    expect(zContentCreate.safeParse({ ...folder, slug: 's'.repeat(201) }).success).toBe(false);
  });

  it('take a slug of letters, digits, - and _ that starts and ends with a letter or digit', () => {
    const accepts = (slug: string) => zContentCreate.safeParse({ kind: 'folder', name: 'Blog', slug }).success;
    for (const slug of ['my-slug_123', '2024', '3d-models', 'MyPost', 'a', '1']) expect(accepts(slug), slug).toBe(true);
    for (const slug of ['', '-post', 'post-', 'post_', '-', 'a/b', 'a.b', 'a b', 'größe', 'a\n']) expect(accepts(slug), slug).toBe(false);
  });

  it('refuse a very long slug at once', () => {
    const started = Date.now();
    expect(zContentUpdate.safeParse({ slug: `${'a'.repeat(200_000)}!` }).success).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('count only the kinds there are', () => {
    expect(zContentCountQuery.safeParse({ kind: 'file' }).success).toBe(false);
    expect(zContentCountQuery.safeParse({}).success).toBe(true);
    expect(zContentCountQuery.safeParse({ kind: 'document' }).success).toBe(true);
  });
});

describe('zContentPageable', () => {
  it('defaults to the root, by name, 20 a page, not deep', () => {
    expect(zContentPageable.parse({})).toEqual({ page: 0, size: 20, sort: 'name', direction: 'asc', deep: false });
  });

  it('reads the folder, deep, kind and search', () => {
    const parentId = '01a15f8b-3ab2-77ea-8f61-f65129e56392';
    expect(zContentPageable.parse({ parentId, deep: 'true', kind: 'document', search: ' blog ' })).toEqual({
      page: 0,
      size: 20,
      sort: 'name',
      direction: 'asc',
      parentId,
      deep: true,
      kind: 'document',
      search: 'blog',
    });
  });

  it('refuses a folder that is not a UUID, an unknown sort, kind or deep', () => {
    for (const query of [{ parentId: '' }, { parentId: 'blog' }, { sort: 'slug' }, { kind: 'file' }, { deep: 'yes' }]) {
      expect(zContentPageable.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });

  it('takes any ids to resolve (a legacy one is not a UUID), all three lists and the locale required', () => {
    const body = { locale: 'default', assets: ['legacy'], links: [], references: [] };
    expect(zContentResolve.safeParse(body).success).toBe(true);
    expect(zContentResolve.safeParse({ ...body, locale: undefined }).success).toBe(false);
    expect(zContentResolve.safeParse({ ...body, links: undefined }).success).toBe(false);
    expect(zContentResolve.safeParse({ ...body, version: 'published' }).success).toBe(false);
  });
});
