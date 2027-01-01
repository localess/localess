import { ANY_ROLE, type SchemaField } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents, schemas } from '../src/infra/database/schema.js';
import { SchemaRepository } from '../src/modules/schemas/repositories/schema.repository.js';
import { api, createTestApp, TestApp, userWithAccess } from './test-app.js';

/** What the editor asks before it saves a schema: which documents the website loses content of (`POST …/losses`). */
describe('app API: what new fields of a schema take off the website', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;
  let ids: Record<string, string>;

  const title = { name: 'title', kind: 'text', translatable: true } as SchemaField;
  const body = (schemas: string[]) => ({ name: 'body', kind: 'schemas', schemas }) as SchemaField;
  const banner = () => ({ _id: newUuid(), _schema: 'banner' });
  const home = { count: 1, first: [{ name: 'HOME', fullSlug: 'home' }] };
  const losses = async (name: string, fields?: SchemaField[]) => {
    const response = await admin.post(`${base}/${ids[name]}/losses`, { fields });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };

  async function addDocument(slug: string, data: Record<string, unknown>, parentId: string | null = null): Promise<string> {
    const id = newUuid();
    await t.db.insert(contents).values({
      spaceId,
      id,
      parentId,
      kind: 'document',
      name: slug.toUpperCase(),
      slug,
      schema: 'page',
      data: { _id: id, _schema: 'page', ...data },
    });
    return id;
  }

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
  });

  // `page` with a title and a body of cards and banners; a card holds banners too.
  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json().id;
    base = `/api/app/spaces/${spaceId}/schemas`;
    ids = {};
    for (const [name, type] of [
      ['banner', 'node'],
      ['card', 'node'],
      ['page', 'root'],
      ['colors', 'enum'],
    ])
      ids[name] = (await admin.post(base, { name, type })).json().id;
    for (const [name, fields] of [
      ['card', [title, body(['banner'])]],
      ['page', [title, body(['card', 'banner'])]],
    ] as const)
      expect((await admin.put(`${base}/${ids[name]}`, { fields })).statusCode).toBe(200);
  });

  afterAll(() => t?.close());

  it('answers each loss with its documents, only those some document has, and changes nothing', async () => {
    await addDocument('home', { title: 'Hello', body: [banner(), banner()] });
    await addDocument('empty', { title: '' });

    expect(await losses('page', [title, body(['card'])])).toEqual([
      { reason: 'schema-unlisted', field: 'body', schema: 'banner', documents: home },
    ]);
    // Nobody holds a card: not a word about it.
    expect(await losses('page', [title, body(['banner'])])).toEqual([]);
    expect(await losses('page', [{ ...title, name: 'headline' }, { name: 'body', kind: 'text' } as SchemaField])).toEqual([
      { reason: 'field-removed', field: 'title', documents: home },
      { reason: 'kind-changed', field: 'body', documents: home },
    ]);
    expect((await losses('page')).map((it: { field: string }) => it.field)).toEqual(['title', 'body']);
    expect((await admin.get(`${base}/${ids['page']}`)).json().fields).toEqual([title, body(['card', 'banner'])]);
  });

  it('says what the CDN then leaves out, at the next publish of the document', async () => {
    const id = await addDocument('home', { title: 'Hello', body: [banner(), { _id: 'c', _schema: 'card' }] });
    const { token } = (await admin.post(`/api/app/spaces/${spaceId}/tokens`, { name: 'Site', type: 'public' })).json();
    const published = async () => {
      expect((await admin.post(`/api/app/spaces/${spaceId}/contents/${id}/publish`)).statusCode).toBeLessThan(300);
      const redirect = await t.request({ method: 'GET', url: `/api/cdn/v1/spaces/${spaceId}/contents/${id}?token=${token}` });
      const { data } = (await t.request({ method: 'GET', url: redirect.headers.location })).json();
      return { title: data.title, body: data.body?.map((it: { _schema: string }) => it._schema) };
    };
    const fields = [body(['card'])];

    expect(await published()).toEqual({ title: 'Hello', body: ['banner', 'card'] });
    expect(await losses('page', fields)).toEqual([
      { reason: 'field-removed', field: 'title', documents: home },
      { reason: 'schema-unlisted', field: 'body', schema: 'banner', documents: home },
    ]);
    expect((await admin.put(`${base}/${ids['page']}`, { fields, acceptedLosses: await losses('page', fields) })).statusCode).toBe(200);
    expect(await published()).toEqual({ title: undefined, body: ['card'] });
    // Undone, it is all back: the draft kept it.
    await admin.put(`${base}/${ids['page']}`, { fields: [title, body(['card', 'banner'])] });
    expect(await published()).toEqual({ title: 'Hello', body: ['banner', 'card'] });
  });

  it('names old translations that come back, refuses them unasked, and serves them once accepted', async () => {
    const shared = { ...title, translatable: false } as SchemaField;
    expect((await admin.put(`${base}/${ids['page']}`, { fields: [shared, body(['card', 'banner'])] })).statusCode).toBe(200);
    await addDocument('home', { title: 'New price: 20', title_i18n_de: 'Alter Preis: 10' });
    await admin.post(`/api/app/spaces/${spaceId}/locales`, { localeId: 'de' });
    const fields = [title, body(['card', 'banner'])];

    const found = await losses('page', fields);
    expect(found).toEqual([{ reason: 'translations-restored', field: 'title', documents: home }]);
    const refused = await admin.put(`${base}/${ids['page']}`, { fields });
    expect(refused.json()).toMatchObject({
      statusCode: 409,
      message:
        "The website would show something else, which nobody was asked about. Schema 'page': field 'title' is translatable again, and old translations replace what the website shows in 1 document: HOME (home)",
    });
    expect((await admin.put(`${base}/${ids['page']}`, { fields, acceptedLosses: found })).statusCode).toBe(200);
  });

  it('lets one of two changes at once through when only both together lose content', async () => {
    const option = (source: string) => ({ name: 'color', kind: 'option', source }) as SchemaField;
    const values = (...names: string[]) => names.map(value => ({ name: value, value }));
    ids['other'] = (await admin.post(base, { name: 'other', type: 'enum' })).json().id;
    for (const it of ['colors', 'other']) await admin.put(`${base}/${ids[it]}`, { values: values('red', 'green') });
    expect((await admin.put(`${base}/${ids['page']}`, { fields: [option('colors')] })).statusCode).toBe(200);
    await addDocument('home', { color: 'green' });
    const { token } = (await admin.post(`/api/app/spaces/${spaceId}/tokens`, { name: 'CLI', type: 'management' })).json();

    // Long enough for the other one to read the schemas as they are, if nothing holds it back.
    const repository = t.app.get(SchemaRepository);
    const findLosses = repository.findLosses.bind(repository);
    const spy = vi.spyOn(repository, 'findLosses').mockImplementation(async (...args) => {
      const found = await findLosses(...args);
      await new Promise(resolve => setTimeout(resolve, 300));
      return found;
    });
    try {
      // The page takes its colors from the other enum, while that one loses the chosen color.
      const [saved, pushed] = await Promise.all([
        admin.put(`${base}/${ids['page']}`, { fields: [option('other')] }),
        t.request({
          method: 'POST',
          url: `/api/management/v1/spaces/${spaceId}/schemas`,
          headers: { authorization: `Bearer ${token}` },
          payload: { schemas: [{ id: 'other', type: 'enum', values: values('red') }] },
        }),
      ]);
      expect([saved.statusCode === 200, pushed.statusCode === 200].sort()).toEqual([false, true]);
      const refused = saved.statusCode === 200 ? pushed : saved;
      expect(refused.body).toContain('1 document: HOME (home)');
    } finally {
      spy.mockRestore();
    }
  });

  it('leaves the database to the other spaces while many changes of one wait, and refuses more than it lets wait', async () => {
    const other = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id;
    const repository = t.app.get(SchemaRepository);
    let go!: () => void;
    const held = new Promise<void>(resolve => (go = resolve));
    const spy = vi.spyOn(repository, 'findLosses').mockImplementation(async () => {
      await held;
      return [];
    });
    try {
      const saves = Array.from({ length: 60 }, () => admin.put(`${base}/${ids['page']}`, { fields: [title] }));
      const refused = await Promise.any(
        saves.map(it => it.then(response => (response.statusCode === 503 ? response : Promise.reject(new Error('not refused'))))),
      );
      expect(refused.json().message).toBe('Too many schema changes of this space at once. Nothing was changed: try again');

      // Fifty wait, far more than there are database connections.
      expect((await admin.post(`/api/app/spaces/${other}/schemas`, { name: 'card', type: 'node' })).statusCode).toBe(201);
      go();
      const codes = (await Promise.all(saves)).map(it => it.statusCode);
      expect([codes.filter(it => it === 200).length, codes.filter(it => it === 503).length]).toEqual([51, 9]);
    } finally {
      go();
      spy.mockRestore();
    }
  });

  it('starts a new enum that fields already name with the options documents have chosen, so none goes', async () => {
    const option = { name: 'color', kind: 'option', source: 'tones', translatable: true } as SchemaField;
    // Old or imported data: today a field can't name an enum that is not there.
    await t.db
      .update(schemas)
      .set({ fields: [option] })
      .where(eq(schemas.id, ids['page']));
    await admin.post(`/api/app/spaces/${spaceId}/locales`, { localeId: 'de' });
    await addDocument('home', { color: 'green', color_i18n_de: 'red' });
    await addDocument('about', { color: 'green' });

    const created = await admin.post(base, { name: 'tones', type: 'enum' });
    expect(created.statusCode, created.body).toBe(201);
    expect(
      created
        .json()
        .values.map((it: { value: string }) => it.value)
        .sort(),
    ).toEqual(['green', 'red']);
    expect(created.json().values).toContainEqual({ name: 'green', value: 'green' });
    // One that no field names starts empty.
    expect((await admin.post(base, { name: 'sizes', type: 'enum' })).json().values).toBeUndefined();
  });

  it('refuses a save whose losses were not accepted: none, or fewer than there are by now', async () => {
    await addDocument('home', { title: 'Hello' });
    const save = (acceptedLosses?: object[]) => admin.put(`${base}/${ids['page']}`, { fields: [], acceptedLosses });
    const accepted = await losses('page');

    const refused = await save();
    expect(refused.json()).toMatchObject({
      statusCode: 409,
      message:
        "Documents would lose content nobody was asked about. Schema 'page': field 'title' goes, with content in 1 document: HOME (home)",
    });
    // A colleague adds a block meanwhile.
    await addDocument('news', { body: [banner()] });
    expect((await save(accepted)).json().message).toBe(
      "Documents would lose content nobody was asked about. Schema 'page': field 'body' goes, with content in 1 document: NEWS (news)",
    );
    expect((await admin.get(`${base}/${ids['page']}`)).json().fields).toHaveLength(2);

    // More documents with a loss that was accepted don't matter.
    await addDocument('about', { title: 'About' });
    expect((await save(await losses('page'))).statusCode).toBe(200);
  });

  it('answers none for the same fields or more of them, nor for the fields of an enum', async () => {
    await addDocument('home', { title: 'Hello', body: [banner()] });

    expect(await losses('page', [body(['banner', 'card']), title])).toEqual([]);
    expect(await losses('page', [title, body(['card', 'banner']), { name: 'lead', kind: 'text' } as SchemaField])).toEqual([]);
    expect(await losses('colors', [title])).toEqual([]);
  });

  it('looks into blocks of the schema at any depth, not at the same loss in another schema', async () => {
    await addDocument('home', { body: [{ _id: 'c', _schema: 'card', title: 'Card', body: [banner()] }] });

    expect(await losses('card', [title])).toEqual([{ reason: 'field-removed', field: 'body', documents: home }]);
    // The banner sits in the card, which still allows it.
    expect(await losses('page', [title, body(['card'])])).toEqual([]);
  });

  it('compares with the stored fields, as a colleague left them', async () => {
    await addDocument('home', { title: 'Hello', lead: 'Added meanwhile' });
    const lead = { name: 'lead', kind: 'text' } as SchemaField;
    await admin.put(`${base}/${ids['page']}`, { fields: [title, body(['card', 'banner']), lead] });

    expect(await losses('page', [title, body(['card', 'banner'])])).toEqual([{ reason: 'field-removed', field: 'lead', documents: home }]);
  });

  it('counts every document past one page of the search, the first five by path; not those of another space', async () => {
    const folder = newUuid();
    await t.db.insert(contents).values({ spaceId, id: folder, kind: 'folder', name: 'A', slug: 'a' });
    const slugs = Array.from({ length: 205 }, (_, i) => `d-${String(i).padStart(3, '0')}`);
    for (const slug of slugs.toReversed()) await addDocument(slug, { title: slug }, folder);
    const other = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id;
    const id = newUuid();
    const data = { _id: id, _schema: 'page', title: 'x' };
    await t.db.insert(contents).values({ spaceId: other, id, kind: 'document', name: 'X', slug: 'x', schema: 'page', data });

    expect(await losses('page', [body(['card', 'banner'])])).toEqual([
      {
        reason: 'field-removed',
        field: 'title',
        documents: { count: 205, first: slugs.slice(0, 5).map(slug => ({ name: slug.toUpperCase(), fullSlug: `a/${slug}` })) },
      },
    ]);
  });

  it('refuses fields the update refuses, and unknown keys', async () => {
    const url = `${base}/${ids['page']}/losses`;
    expect((await admin.post(url, { fields: [{ name: 'x', kind: 'nothing' }] })).statusCode).toBe(400);
    expect((await admin.post(url, { fields: [], displayName: 'Page' })).statusCode).toBe(400);
    expect((await admin.post(url, { values: [{ name: 'Red' }] })).statusCode).toBe(400);
  });

  it('is for those who may change schemas', async () => {
    const answers: Record<string, number> = {};
    for (const role of ANY_ROLE) {
      const client = api(t, await userWithAccess(t, `${role}@losses.example.com`, { role }));
      answers[role] = (await client.post(`${base}/${ids['page']}/losses`, { fields: [] })).statusCode;
    }
    expect(answers).toEqual({ admin: 200, space_admin: 200, developer: 200, editor: 403, viewer: 403 });
  });
});
