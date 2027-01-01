import { type SchemaExport, TokenType } from '@localess/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents, tokens } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { tokenRow } from './seed.js';
import { api, createTestApp, type TestApp, userWithAccess } from './test-app.js';

/** Schemas, fields and enum values on their way out: stored and pushed, not taken for new documents, and what still uses them. */
describe('deprecated schemas, fields and enum values', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let spaceId: string;
  let management: string;

  const deprecation = { deprecated: true, deprecatedDescription: 'Use article' };
  const title = { name: 'title', kind: 'text' };
  const before = [
    { id: 'banner', type: 'node', fields: [title] },
    {
      id: 'colors',
      type: 'enum',
      values: [
        { name: 'Red', value: 'red' },
        { name: 'Blue', value: 'blue' },
      ],
    },
    {
      id: 'page',
      type: 'root',
      fields: [title, { name: 'color', kind: 'option', source: 'colors' }, { name: 'body', kind: 'schemas', schemas: ['banner'] }],
    },
  ] as SchemaExport[];

  /** Everything deprecated that can be. */
  const after = [
    { ...before[0], ...deprecation },
    {
      ...before[1],
      ...deprecation,
      values: [
        { name: 'Red', value: 'red' },
        { name: 'Blue', value: 'blue', ...deprecation },
      ],
    },
    { ...before[2], ...deprecation, fields: [{ ...title, ...deprecation }, ...(before[2] as { fields: object[] }).fields.slice(1)] },
  ] as SchemaExport[];

  const manage = (method: 'GET' | 'POST', path: string, payload?: object) =>
    t.request({
      method,
      url: `/api/management/v1/spaces/${spaceId}/schemas${path}`,
      headers: { authorization: `Bearer ${management}` },
      payload,
    });
  const push = async (schemas: SchemaExport[]) => {
    const response = await manage('POST', '', { schemas });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ ids: { created: string[]; updated: string[] } }>().ids;
  };
  const appSchemas = async () =>
    (await admin.get(`/api/app/spaces/${spaceId}/schemas`)).json<{ id: string; name: string; deprecated?: boolean }[]>();
  const addDocument = (slug: string, data: object) =>
    t.db.insert(contents).values({
      spaceId,
      id: newUuid(),
      kind: 'document',
      name: slug,
      slug,
      schema: 'page',
      data: { _id: newUuid(), _schema: 'page', ...data } as never,
    });

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
  });
  afterAll(() => t?.close());

  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json<{ id: string }>().id;
    management = newApiToken(TokenType.MANAGEMENT);
    await t.db.insert(tokens).values(tokenRow(spaceId, TokenType.MANAGEMENT, management, 'cli'));
    await push(before);
  });

  it('a push stores them, takes nothing off the website, and pulls back as pushed', async () => {
    await addDocument('home', { title: 'Hi', color: 'blue', body: [{ _id: newUuid(), _schema: 'banner' }] });

    expect((await push(after)).updated).toEqual(['banner', 'colors', 'page']);
    expect((await manage('GET', '')).json()).toEqual(after);
    expect((await push(after)).updated).toEqual([]);

    // Taken back as easily.
    expect((await push(before)).updated).toEqual(['banner', 'colors', 'page']);
    expect((await manage('GET', '')).json()).toEqual(before);
  });

  it('the app saves one with its message, and drops both when it is taken back', async () => {
    const colors = (await appSchemas()).find(it => it.name === 'colors')!;
    const url = `/api/app/spaces/${spaceId}/schemas/${colors.id}`;
    const values = [{ name: 'Red', value: 'red', ...deprecation }];

    expect((await admin.put(url, { ...deprecation, values })).json()).toMatchObject({ ...deprecation, values });
    expect((await admin.get(url)).json()).toMatchObject({ ...deprecation, values });

    const restored = (
      await admin.put(url, { deprecatedDescription: 'Never kept', values: [{ name: 'Red', value: 'red' }] })
    ).json<object>();
    expect(restored).not.toHaveProperty('deprecated');
    expect(restored).not.toHaveProperty('deprecatedDescription');
  });

  it('takes no new document of a deprecated root schema (409), and keeps the ones there are', async () => {
    const add = (slug: string) => admin.post(`/api/app/spaces/${spaceId}/contents`, { kind: 'document', name: slug, slug, schema: 'page' });
    const created = await add('home');
    expect(created.statusCode, created.body).toBe(201);
    await push(after);

    const refused = await add('news');
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ message: "Schema 'page' is deprecated: no new documents of it" });
    const { id } = created.json<{ id: string }>();
    const home = `/api/app/spaces/${spaceId}/contents/${id}`;
    expect((await admin.patch(home, { name: 'Start', slug: 'start' })).statusCode).toBeLessThan(300);
    const data = { _id: id, _schema: 'page', title: 'Hello' };
    expect((await admin.put(`${home}/data`, { data, assets: [], links: [], references: [] })).statusCode).toBeLessThan(300);
    expect((await admin.post(`${home}/publish`)).statusCode).toBeLessThan(300);
    // A copy is a new document too.
    expect((await admin.post(`${home}/clone`)).statusCode).toBe(409);

    await push(before);
    expect((await add('news')).statusCode).toBe(201);
  });

  it('counts what still uses them, the same for the app and the CLI', async () => {
    const counts = async () => {
      const app = (await admin.get(`/api/app/spaces/${spaceId}/schemas/deprecated`)).json<unknown>();
      expect((await manage('GET', '/deprecated')).json()).toEqual(app);
      return app;
    };
    expect(await counts()).toEqual([]);
    await push(after);
    const banner = () => ({ _id: newUuid(), _schema: 'banner' });
    await addDocument('home', { title: 'Hi', color: 'blue', body: [banner(), banner()] });
    await addDocument('news', { title: 'News', color: 'red' });
    await addDocument('empty', {});

    expect(await counts()).toEqual([
      { schema: 'banner', usage: { documents: 1, fields: 1 }, fields: [], values: [] },
      { schema: 'colors', usage: { documents: 0, fields: 1 }, fields: [], values: [{ value: 'blue', documents: 1 }] },
      { schema: 'page', usage: { documents: 3, fields: 0 }, fields: [{ name: 'title', documents: 2 }], values: [] },
    ]);
  });

  it('answers a viewer of the space, and 404 for a space or a token of another', async () => {
    const viewer = api(t, await userWithAccess(t, `viewer-${spaceId}@example.com`, { role: 'viewer' }));
    expect((await viewer.get(`/api/app/spaces/${spaceId}/schemas/deprecated`)).statusCode).toBe(200);
    expect((await admin.get(`/api/app/spaces/${newUuid()}/schemas/deprecated`)).statusCode).toBe(404);
    const other = await t.request({
      method: 'GET',
      url: `/api/management/v1/spaces/${newUuid()}/schemas/deprecated`,
      headers: { authorization: `Bearer ${management}` },
    });
    expect(other.statusCode).toBeGreaterThanOrEqual(401);
  });
});
