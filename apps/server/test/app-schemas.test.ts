import { SchemaField, SchemaFieldKind } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents } from '../src/infra/database/schema.js';
import { SchemaRepository } from '../src/modules/schemas/repositories/schema.repository.js';
import { S1, UUID_V7 } from './ids.js';
import { api, createTestApp, insertSpace, TestApp, userWithAccess } from './test-app.js';

describe('app API: schemas', () => {
  let t: TestApp;
  let editor: ReturnType<typeof api>;
  let contentReader: ReturnType<typeof api>;
  let other: ReturnType<typeof api>;
  const base = `/api/app/spaces/${S1}/schemas`;

  beforeAll(async () => {
    t = await createTestApp();
    await insertSpace(t.db, { id: S1, name: 'S', locales: [{ id: 'en', name: 'English' }], defaultLocale: { id: 'en', name: 'English' } });
    editor = api(
      t,
      await userWithAccess(t, 'editor@example.com', {
        role: 'developer',
      }),
    );
    contentReader = api(t, await userWithAccess(t, 'reader@example.com', { role: 'viewer' }));
    // Every role reads schemas: only a user without one may not.
    other = api(t, await userWithAccess(t, 'other@example.com', { role: null }));
  });

  afterAll(() => t?.close());

  const ids: Record<string, string> = {};

  it('creates schemas with a UUIDv7 id and a unique name, refusing duplicates and bad names', async () => {
    const response = await editor.post(base, { name: 'page', type: 'root', displayName: 'Page' });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ id: expect.stringMatching(UUID_V7), name: 'page', type: 'root', displayName: 'Page' });
    expect(response.json()).not.toHaveProperty('spaceId');
    ids['page'] = response.json().id;
    expect((await editor.post(base, { name: 'page', type: 'node' })).statusCode).toBe(409);
    expect((await editor.post(base, { name: 'bad name!', type: 'node' })).statusCode).toBe(400);
    expect((await editor.post('/api/app/spaces/missing/schemas', { name: 'xx', type: 'node' })).statusCode).toBe(404);
  });

  it('takes the names an export imports again: the push and import rule, on create and rename', async () => {
    for (const name of ['Localess', 'localess-content', 'LocalessHero', '1', '1card', 'a', 'card-', 'x'.repeat(51), 'my card']) {
      const created = await editor.post(base, { name, type: 'node' });
      expect(created.statusCode, name).toBe(400);
      expect((await editor.put(`${base}/${ids['page']}/name`, { name })).statusCode, name).toBe(400);
    }
    expect((await editor.post(base, { name: 'LocalessHero', type: 'node' })).json().message).toEqual([
      'name: Schema names starting with Localess are reserved',
    ]);
    for (const name of ['content', 'assets', 'hero-banner', 'hero_banner', 'blog.post', 'x'.repeat(50)]) {
      const created = await editor.post(base, { name, type: 'node' });
      expect(created.statusCode, name).toBe(201);
      expect((await editor.delete(`${base}/${created.json().id}`)).statusCode).toBe(204);
    }
  });

  it('can be read by any role, ordered by name and filtered by type', async () => {
    ids['colors'] = (await editor.post(base, { name: 'colors', type: 'enum' })).json().id;
    expect((await contentReader.get(base)).json().map((s: { name: string }) => s.name)).toEqual(['colors', 'page']);
    expect((await contentReader.get(`${base}?type=enum`)).json().map((s: { id: string }) => s.id)).toEqual([ids['colors']]);
    expect((await contentReader.get(`${base}/${ids['page']}`)).json().name).toBe('page');
    // Routes take the UUID only, not the name.
    expect((await contentReader.get(`${base}/page`)).statusCode).toBe(404);
    expect((await other.get(base)).statusCode).toBe(404);
    expect((await contentReader.post(base, { name: 'x', type: 'node' })).statusCode).toBe(403);
  });

  it('replaces the editable fields, clearing absent ones', async () => {
    const url = `${base}/${ids['page']}`;
    await editor.put(url, { displayName: 'Page', description: 'A page', fields: [{ name: 'title', kind: 'text' }] });
    const response = await editor.put(url, { fields: [{ name: 'title', kind: 'text', translatable: true }] });
    expect(response.json()).toEqual({
      id: ids['page'],
      name: 'page',
      type: 'root',
      fields: [{ name: 'title', kind: 'text', translatable: true }],
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
  });

  it('refuses fields and enum values that are not valid, dropping keys a field kind does not have', async () => {
    const url = `${base}/${ids['page']}`;
    for (const fields of [
      [{ name: 'title', kind: 'WIDGET' }],
      [{ name: 'Bad Name', kind: 'text' }],
      [{ name: '_schema', kind: 'text' }],
      [{ name: 'color', kind: 'option' }],
      [{ name: 'title', kind: 'text', maxLength: 'long' }],
    ]) {
      expect((await editor.put(url, { fields })).statusCode, JSON.stringify(fields)).toBe(400);
    }
    expect((await editor.put(`${base}/${ids['colors']}`, { values: [{ name: 'red' }] })).statusCode).toBe(400);

    const response = await editor.put(url, {
      fields: [
        { name: 'title', kind: 'text', translatable: true, extra: 1 },
        { name: 'next', kind: 'reference', translatable: true },
      ],
    });
    expect(response.json().fields).toEqual([
      { name: 'title', kind: 'text', translatable: true },
      { name: 'next', kind: 'reference' },
    ]);
  });

  it('refuses fields that break a rule across fields, saying which', async () => {
    const url = `${base}/${ids['page']}`;
    const before = (await editor.get(url)).json().fields;
    const refused = await editor.put(url, {
      previewField: 'body',
      fields: [
        { name: 'title', kind: 'text' },
        { name: 'title', kind: 'textarea' },
        { name: 'body', kind: 'richtext' },
        { name: 'items', kind: 'schemas', schemas: ['page', 'gone'] },
        { name: 'color', kind: 'option', source: 'page' },
      ],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().message).toBe(
      "Schema 'page' is not valid: field 'title' is defined more than once; preview field 'body' is a richtext field, which can not be a preview; " +
        "field 'items' allows 'page', which is not a node schema; field 'items' allows 'gone', which does not exist; " +
        "field 'color' takes its options from 'page', which is not an enum schema",
    );
    expect((await editor.get(url)).json().fields).toEqual(before);
    const ok = await editor.put(url, {
      previewField: 'title',
      fields: [
        { name: 'title', kind: 'text' },
        { name: 'color', kind: 'option', source: 'colors' },
      ],
    });
    expect(ok.statusCode).toBe(200);
    await editor.put(url, { fields: [{ name: 'title', kind: 'text', translatable: true }] });
  });

  it('stores only what a schema type has: fields and a preview field for ROOT/NODE, values for ENUM', async () => {
    const page = await editor.put(`${base}/${ids['page']}`, {
      previewField: 'title',
      fields: [{ name: 'title', kind: 'text' }],
      values: [{ name: 'Red', value: 'red' }],
    });
    expect(page.json()).toMatchObject({ previewField: 'title', fields: [{ name: 'title', kind: 'text' }] });
    expect(page.json()).not.toHaveProperty('values');

    const colors = await editor.put(`${base}/${ids['colors']}`, {
      previewField: 'title',
      fields: [{ name: 'title', kind: 'text' }],
      values: [{ name: 'Red', value: 'red' }],
    });
    expect(colors.json()).toMatchObject({ type: 'enum', values: [{ name: 'Red', value: 'red' }] });
    expect(colors.json()).not.toHaveProperty('fields');
    expect(colors.json()).not.toHaveProperty('previewField');
    await editor.put(`${base}/${ids['page']}`, { fields: [{ name: 'title', kind: 'text', translatable: true }] });
  });

  it('refuses a name taking the type name of another schema (hero-banner and HeroBanner), on create and rename', async () => {
    const hero = await editor.post(base, { name: 'HeroBanner', type: 'node' });
    expect(hero.statusCode).toBe(201);
    for (const name of ['hero-banner', 'heroBanner', 'hero_banner']) {
      const created = await editor.post(base, { name, type: 'node' });
      expect(created.statusCode, name).toBe(409);
      expect(created.json().message, name).toBe(
        `Schema '${name}' takes the type name HeroBanner, as the schema 'HeroBanner' does: use another name`,
      );
    }
    const otherCase = await editor.post(base, { name: 'herobanner', type: 'node' });
    expect(otherCase.statusCode).toBe(409);
    expect(otherCase.json().message).toBe(
      "Schema 'herobanner' takes the type name Herobanner, which differs only in case from HeroBanner of the schema 'HeroBanner': use another name",
    );
    const other = await editor.post(base, { name: 'Promo', type: 'node' });
    expect((await editor.put(`${base}/${other.json().id}/name`, { name: 'hero.banner' })).statusCode).toBe(409);
    // Its own type name: a rename that only changes the spelling.
    const respelled = await editor.put(`${base}/${hero.json().id}/name`, { name: 'hero-banner' });
    expect(respelled.statusCode).toBe(200);
    for (const it of [hero, other]) expect((await editor.delete(`${base}/${it.json().id}`)).statusCode).toBe(204);
  });

  it('takes one of two names with one type name, created or renamed at the same moment', async () => {
    const created = await Promise.all(
      ['race-card', 'RaceCard', 'race_card', 'racecard'].map(name => editor.post(base, { name, type: 'node' })),
    );
    expect(created.map(it => it.statusCode).sort()).toEqual([201, 409, 409, 409]);
    const [one, two] = await Promise.all(['one', 'two'].map(name => editor.post(base, { name: `race-${name}`, type: 'node' })));
    const renamed = await Promise.all([
      editor.put(`${base}/${one.json().id}/name`, { name: 'race-tile' }),
      editor.put(`${base}/${two.json().id}/name`, { name: 'RaceTile' }),
    ]);
    expect(renamed.map(it => it.statusCode).sort()).toEqual([200, 409]);
    const winner = created.find(it => it.statusCode === 201)!;
    for (const it of [winner, one, two]) expect((await editor.delete(`${base}/${it.json().id}`)).statusCode).toBe(204);
  });

  it('renames: a new name under the same id, refusing a taken name', async () => {
    const url = `${base}/${ids['page']}/name`;
    expect((await editor.put(url, { name: 'colors' })).statusCode).toBe(409);
    const response = await editor.put(url, { name: 'article' });
    expect(response.json()).toMatchObject({ id: ids['page'], name: 'article', fields: [{ name: 'title' }] });
    expect((await editor.get(`${base}/${ids['page']}`)).json().name).toBe('article');
  });

  it('creates a schema to delete later', async () => {
    const created = (await editor.post(base, { name: 'hero', type: 'node' })).json();
    expect(created.id).toMatch(UUID_V7);
    ids['hero'] = created.id;
  });

  describe("in use: referred to by another schema's fields, or the schema of contents", () => {
    let card: string;
    let blocks: string;
    const docsFolder = newUuid();
    const doc = (name: string) => ({
      spaceId: S1,
      id: newUuid(),
      parentId: docsFolder,
      kind: 'document' as const,
      name,
      slug: name,
      schema: 'blocks',
      data: { _id: name, _schema: 'blocks' },
    });

    beforeAll(async () => {
      card = (await editor.post(base, { name: 'card', type: 'node' })).json().id;
      blocks = (await editor.post(base, { name: 'blocks', type: 'root' })).json().id;
      await editor.put(`${base}/${blocks}`, {
        fields: [
          { name: 'items', kind: 'schemas', schemas: ['card'] },
          { name: 'color', kind: 'option', source: 'colors' },
          { name: 'tint', kind: 'options', source: 'colors' },
        ],
      });
      // A NODE allowing itself as a block: nested cards.
      await editor.put(`${base}/${card}`, { fields: [{ name: 'children', kind: 'schemas', schemas: ['card'] }] });
      await t.db.insert(contents).values({ spaceId: S1, id: docsFolder, kind: 'folder', name: 'Docs', slug: 'docs' });
      await t.db
        .insert(contents)
        .values([
          ...['f', 'b', 'e', 'a', 'd', 'c'].map(doc),
          { ...doc('nested'), data: { _id: 'n', _schema: 'blocks', items: [{ _id: 'n1', _schema: 'card' }] } },
        ]);
    });

    it('reports the fields that refer to a schema and the contents using it, the first five by full slug', async () => {
      expect((await contentReader.get(`${base}/${card}/usage`)).json()).toEqual({
        fields: [{ schema: 'blocks', field: 'items' }],
        contents: { count: 0, first: [] },
        blocks: { count: 1, first: [{ name: 'nested', fullSlug: 'docs/nested' }] },
      });
      expect((await contentReader.get(`${base}/${ids['colors']}/usage`)).json()).toEqual({
        fields: [
          { schema: 'blocks', field: 'color' },
          { schema: 'blocks', field: 'tint' },
        ],
        contents: { count: 0, first: [] },
        blocks: { count: 0, first: [] },
      });
      // Its own `children` field allowing `card` is no use: it goes with the schema.
      expect((await contentReader.get(`${base}/${blocks}/usage`)).json()).toEqual({
        fields: [],
        contents: { count: 7, first: ['a', 'b', 'c', 'd', 'e'].map(name => ({ name, fullSlug: `docs/${name}` })) },
        blocks: { count: 0, first: [] },
      });
      expect((await contentReader.get(`${base}/${newUuid()}/usage`)).statusCode).toBe(404);
      expect((await other.get(`${base}/${card}/usage`)).statusCode).toBe(404);
    });

    it('refuses to rename or delete a schema in use, saying where it is used', async () => {
      const rename = await editor.put(`${base}/${card}/name`, { name: 'tile' });
      expect(rename.statusCode).toBe(409);
      expect(rename.json().message).toBe(
        "Schema 'card' is in use: referenced by 'blocks' field 'items'; blocks in 1 document: nested (docs/nested)",
      );
      const removal = await editor.delete(`${base}/${blocks}`);
      expect(removal.statusCode).toBe(409);
      expect(removal.json().message).toBe(
        "Schema 'blocks' is in use: used by 7 contents: a (docs/a), b (docs/b), c (docs/c), d (docs/d), e (docs/e) and 2 more",
      );
      expect((await editor.delete(`${base}/${ids['colors']}`)).json().message).toBe(
        "Schema 'colors' is in use: referenced by 'blocks' field 'color', 'blocks' field 'tint'",
      );
      expect((await editor.get(`${base}/${card}`)).json().name).toBe('card');
      expect((await editor.get(`${base}/${blocks}`)).statusCode).toBe(200);
    });

    it('renames and deletes once nothing uses it any more', async () => {
      await t.db.delete(contents).where(eq(contents.spaceId, S1));
      expect((await editor.delete(`${base}/${blocks}`)).statusCode).toBe(204);
      // Its own field allowing it follows the new name.
      expect((await editor.put(`${base}/${card}/name`, { name: 'tile' })).json()).toMatchObject({
        name: 'tile',
        fields: [{ name: 'children', kind: 'schemas', schemas: ['tile'] }],
      });
      expect((await editor.delete(`${base}/${card}`)).statusCode).toBe(204);
    });
  });

  it('writes no field that refers to a schema gone since the service checked it', async () => {
    const repository = t.app.get(SchemaRepository);
    const gone = await repository.create(S1, { name: 'gone', type: 'node' }, []);
    const stale = { fields: [{ name: 'hero', kind: SchemaFieldKind.SCHEMA, schemas: ['gone'] }] as SchemaField[] };
    await repository.delete(S1, gone);
    // As if the service checked while `gone` still existed: the same check again under the lock, a 409.
    await expect(repository.update(S1, ids['page'], stale, { accepted: [], locales: [] })).rejects.toThrow(
      "Schema 'gone' was renamed or deleted meanwhile",
    );
    expect((await editor.get(`${base}/${ids['page']}`)).json().fields).toEqual([{ name: 'title', kind: 'text', translatable: true }]);
  });

  it('deletes', async () => {
    expect((await editor.delete(`${base}/${ids['hero']}`)).statusCode).toBe(204);
    expect((await editor.delete(`${base}/${ids['hero']}`)).statusCode).toBe(404);
    expect((await editor.delete(`${base}/hero`)).statusCode).toBe(404);
  });
});
