import { SchemaFieldKind, TokenType } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents, schemas, tokens } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { S1 } from './ids.js';
import { seedAsset, tokenRow } from './seed.js';
import { api, createTestApp, insertSpace, type TestApp, userWithAccess } from './test-app.js';

/**
 * A clone stores the asset, link and reference ids its data points to, as every writer of a document's data does
 * (`contentRefs` in @localess/shared): the CDN resolves them, before anyone edits the clone.
 */
describe('cloning a document', () => {
  let t: TestApp;
  let editor: ReturnType<typeof api>;
  const base = `/api/app/spaces/${S1}/contents`;
  const TOKEN = newApiToken(TokenType.PREVIEW);
  const IMAGE = newUuid();
  const PHOTO = newUuid();

  beforeAll(async () => {
    t = await createTestApp();
    await insertSpace(t.db, {
      id: S1,
      name: 'S',
      locales: [
        { id: 'en', name: 'English' },
        { id: 'de', name: 'German' },
      ],
    });
    await t.db.insert(schemas).values([
      {
        id: newUuid(),
        spaceId: S1,
        name: 'page',
        type: 'root',
        fields: [
          { name: 'image', kind: SchemaFieldKind.ASSET },
          { name: 'link', kind: SchemaFieldKind.LINK, translatable: true },
          { name: 'related', kind: SchemaFieldKind.REFERENCE },
          { name: 'body', kind: SchemaFieldKind.SCHEMAS, schemas: ['card'] },
        ],
      },
      { id: newUuid(), spaceId: S1, name: 'card', type: 'node', fields: [{ name: 'photo', kind: SchemaFieldKind.ASSET }] },
    ]);
    await t.db.insert(tokens).values(tokenRow(S1, TokenType.PREVIEW, TOKEN, 't'));
    for (const id of [IMAGE, PHOTO]) await seedAsset(t, { id, extension: '.png', type: 'image/png' });
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
  });

  afterAll(() => t?.close());

  const create = async (slug: string) => {
    const response = await editor.post(base, { kind: 'document', name: slug, slug, schema: 'page' });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ id: string }>().id;
  };
  const refsOf = async (id: string) => {
    const [row] = await t.db
      .select({ assets: contents.assets, links: contents.links, references: contents.references })
      .from(contents)
      .where(and(eq(contents.spaceId, S1), eq(contents.id, id)));
    return row;
  };
  const cdn = async (id: string, query: string) => {
    const redirect = await t.request({ method: 'GET', url: `/api/cdn/v1/spaces/${S1}/contents/${id}?token=${TOKEN}${query}` });
    return (await t.request({ method: 'GET', url: redirect.headers.location })).json();
  };

  it('stores the ids its data points to (every locale, every block), and the CDN resolves them once published', async () => {
    const about = await create('about');
    const author = await create('author');
    const home = await create('home');
    // Only the German link points to a document: the ids come from every locale.
    const data = {
      _id: 'r',
      _schema: 'page',
      image: { kind: 'asset', uri: IMAGE },
      link: { kind: 'link', type: 'url', target: '_blank', uri: 'https://example.com' },
      link_i18n_de: { kind: 'link', type: 'content', target: '_self', uri: about },
      related: { kind: 'reference', uri: author },
      body: [{ _id: 'b', _schema: 'card', photo: { kind: 'asset', uri: PHOTO } }],
    };
    expect((await editor.put(`${base}/${home}/data`, { data })).statusCode).toBe(200);

    const clone = await editor.post(`${base}/${home}/clone`);
    expect(clone.statusCode, clone.body).toBe(201);
    const cloneId = clone.json<{ id: string }>().id;
    expect(await refsOf(cloneId)).toEqual({
      assets: [IMAGE, PHOTO].sort(),
      links: [about],
      references: [author],
    });
    expect(await refsOf(cloneId)).toEqual(await refsOf(home));

    for (const id of [about, author, cloneId]) expect((await editor.post(`${base}/${id}/publish`)).statusCode).toBe(204);
    const published = await cdn(cloneId, '&locale=de&resolveAsset=true&resolveLink=true&resolveReference=true');
    expect(Object.keys(published.assets ?? {}).sort()).toEqual([IMAGE, PHOTO].sort());
    expect(Object.keys(published.links ?? {})).toEqual([about]);
    expect(Object.keys(published.references ?? {})).toEqual([author]);
  });

  it('a document cloned without data stores no ids', async () => {
    const empty = await create('empty');
    const clone = (await editor.post(`${base}/${empty}/clone`)).json<{ id: string }>();
    expect(await refsOf(clone.id)).toEqual({ assets: null, links: null, references: null });
  });

  it('a long slug is shortened to make room for the suffix: the clone can be renamed like any document', async () => {
    const cloneOf = async (slug: string) => {
      const response = await editor.post(`${base}/${await create(slug)}/clone`);
      expect(response.statusCode, response.body).toBe(201);
      return response.json<{ id: string; slug: string }>();
    };

    // 194 characters and the 6 of the suffix: just fits, nothing cut.
    const fits = 'f'.repeat(194);
    expect((await cloneOf(fits)).slug).toMatch(new RegExp(`^${fits}-[a-z0-9]{5}$`));

    const long = await cloneOf('s'.repeat(200));
    expect(long.slug).toMatch(/^s{194}-[a-z0-9]{5}$/);
    expect((await editor.patch(`${base}/${long.id}`, { name: 'Renamed', slug: long.slug })).statusCode).toBe(200);

    // Cut right after a dash: not two of them.
    expect((await cloneOf(`${'d'.repeat(193)}-${'e'.repeat(6)}`)).slug).toMatch(/^d{193}-[a-z0-9]{5}$/);
  });

  it('a long name is shortened to make room for the suffix too, never inside an emoji', async () => {
    const cloneOf = async (name: string, slug: string) => {
      const created = await editor.post(base, { kind: 'document', name, slug, schema: 'page' });
      expect(created.statusCode, created.body).toBe(201);
      const response = await editor.post(`${base}/${created.json<{ id: string }>().id}/clone`);
      expect(response.statusCode, response.body).toBe(201);
      return response.json<{ id: string; name: string; slug: string }>();
    };

    // 244 characters and the 6 of the suffix: just fits, nothing cut.
    expect((await cloneOf('f'.repeat(244), 'name-fits')).name).toMatch(/^f{244} [a-z0-9]{5}$/);

    const long = await cloneOf('n'.repeat(250), 'name-long');
    expect(long.name).toMatch(/^n{244} [a-z0-9]{5}$/);
    expect((await editor.patch(`${base}/${long.id}`, { name: long.name, slug: 'renamed' })).statusCode).toBe(200);

    expect((await cloneOf(`a${'😀'.repeat(124)}`, 'name-emoji')).name).toMatch(/^a(😀){121} [a-z0-9]{5}$/u);
    // Cut right after a space: not two of them.
    expect((await cloneOf(`${'d'.repeat(243)} ${'e'.repeat(6)}`, 'name-space')).name).toMatch(/^d{243} [a-z0-9]{5}$/);
  });
});
