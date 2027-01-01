import { type SchemaExport, type SchemaLeftOut, type SchemaPushResponse, TokenType } from '@localess/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents, tokens } from '../src/infra/database/schema.js';
import { lockContents } from '../src/shared/data-rules/content-snapshots.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { tokenRow } from './seed.js';
import { api, createTestApp, type TestApp, userWithAccess } from './test-app.js';

/** The schemas a push leaves out: what uses them, and the unused ones deleted with it when it says so. */
describe('Management API: schemas a push leaves out', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let spaceId: string;
  let management: string;

  const none = { count: 0, first: [] };
  const unused = { fields: [], contents: none, blocks: none };
  const title = { name: 'title', kind: 'text' };
  const body = (...schemas: string[]) => ({ name: 'body', kind: 'schemas', schemas });
  const schema = (id: string, type: 'root' | 'node', ...fields: object[]) => ({ id, type, fields }) as SchemaExport;
  const colors = { id: 'colors', type: 'enum', values: [{ name: 'Red', value: 'red' }] } as SchemaExport;

  const post = (path: string, payload: object) =>
    t.request({
      method: 'POST',
      url: `/api/management/v1/spaces/${spaceId}/schemas${path}`,
      headers: { authorization: `Bearer ${management}` },
      payload,
    });
  const push = async (schemas: SchemaExport[], more: object = {}) => {
    const response = await post('', { schemas, ...more });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<SchemaPushResponse>();
  };
  const leftOut = async (...schemas: SchemaExport[]) => (await post('/left-out', { schemas })).json<SchemaLeftOut[]>();
  const names = async () =>
    (await admin.get(`/api/app/spaces/${spaceId}/schemas`))
      .json<{ name: string }[]>()
      .map(it => it.name)
      .sort();
  const addDocument = async (slug: string, of: string, data: object = {}) => {
    const id = newUuid();
    await t.db.insert(contents).values({
      spaceId,
      id,
      kind: 'document',
      name: slug.toUpperCase(),
      slug,
      schema: of,
      data: { _id: id, _schema: of, ...data } as never,
    });
    return id;
  };
  const block = (of: string) => ({ _id: newUuid(), _schema: of });

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
  });
  afterAll(() => t?.close());

  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json<{ id: string }>().id;
    management = newApiToken(TokenType.MANAGEMENT);
    await t.db.insert(tokens).values(tokenRow(spaceId, TokenType.MANAGEMENT, management, 'cli'));
  });

  it('says what uses each: its documents, its blocks and the fields of the schemas that stay', async () => {
    const page = schema('page', 'root', title, body('banner'), { name: 'color', kind: 'option', source: 'colors' });
    await push([page, schema('banner', 'node', title), schema('landing', 'root', title), schema('spare', 'node'), colors]);
    await addDocument('home', 'page', { body: [block('banner')] });
    await addDocument('sale', 'landing');

    expect(await leftOut(page)).toEqual([
      {
        id: 'banner',
        usage: {
          fields: [{ schema: 'page', field: 'body' }],
          contents: none,
          blocks: { count: 1, first: [{ name: 'HOME', fullSlug: 'home' }] },
        },
        onlyWith: [],
      },
      { id: 'colors', usage: { ...unused, fields: [{ schema: 'page', field: 'color' }] }, onlyWith: [] },
      { id: 'landing', usage: { ...unused, contents: { count: 1, first: [{ name: 'SALE', fullSlug: 'sale' }] } }, onlyWith: [] },
      { id: 'spare', usage: unused, onlyWith: [] },
    ]);
    // As the push leaves the fields: the enum is free, the block is not.
    expect(await leftOut(schema('page', 'root', title, body('spare')))).toMatchObject([
      { id: 'banner', usage: { fields: [], blocks: { count: 1 } } },
      { id: 'colors', usage: unused },
      { id: 'landing' },
      { id: 'spare', usage: { fields: [{ schema: 'page', field: 'body' }] } },
    ]);
    expect(await names()).toEqual(['banner', 'colors', 'landing', 'page', 'spare']);
  });

  it('deletes the unused ones it names, keeps and reports those in use, and leaves the others alone', async () => {
    const page = schema('page', 'root', title);
    await push([page, schema('landing', 'root', title), schema('spare', 'node'), schema('press', 'node')]);
    const sale = await addDocument('sale', 'landing', { title: 'Sale' });

    const answer = await push([page], { deleteUnused: ['landing', 'spare', 'never-there'] });
    expect(answer).toEqual({
      message: 'Created 0, updated 0, deleted 1 schemas (1 unchanged)',
      counts: { created: 0, updated: 0, unchanged: 1, deleted: 1 },
      ids: { created: [], updated: [], deleted: ['spare'] },
      kept: [{ id: 'landing', usage: { ...unused, contents: { count: 1, first: [{ name: 'SALE', fullSlug: 'sale' }] } }, onlyWith: [] }],
    });
    expect(await names()).toEqual(['landing', 'page', 'press']);

    // Nothing takes a schema in use away, accepted losses included.
    const accepted = {
      deleteUnused: ['landing'],
      acceptedLosses: [{ id: 'landing', losses: [{ reason: 'field-removed', field: 'title' }] }],
    };
    expect((await push([page], accepted)).ids.deleted).toEqual([]);

    await t.db.delete(contents).where(eq(contents.id, sale));
    expect((await push([page], { deleteUnused: ['landing'] })).ids.deleted).toEqual(['landing']);
  });

  it('checks against the schemas as the push leaves them: a field that lets go of a block frees it in the same push', async () => {
    await push([schema('page', 'root', title, body('banner')), schema('banner', 'node')]);
    const keeping = await push([schema('page', 'root', body('banner'), title)], { deleteUnused: ['banner'] });
    expect(keeping).toMatchObject({
      ids: { deleted: [] },
      kept: [{ id: 'banner', usage: { fields: [{ schema: 'page', field: 'body' }] } }],
    });

    expect((await push([schema('page', 'root', title)], { deleteUnused: ['banner'] })).ids).toEqual({
      created: [],
      updated: ['page'],
      deleted: ['banner'],
    });
  });

  it('keeps a block schema whose blocks the same push hides, until a later push', async () => {
    const page = schema('page', 'root', title, body('banner'));
    const without = schema('page', 'root', title);
    await push([page, schema('banner', 'node')]);
    await addDocument('home', 'page', { title: 'Hello', body: [block('banner')] });
    const blocks = { count: 1, first: [{ name: 'HOME', fullSlug: 'home' }] };

    // The field goes, as accepted. Its blocks stay in the draft, for undoing that to bring back: so does their schema.
    expect(await leftOut(without)).toEqual([{ id: 'banner', usage: { ...unused, blocks }, onlyWith: [] }]);
    const accepted = [{ id: 'page', losses: [{ reason: 'field-removed', field: 'body' }] }];
    const answer = await push([without], { deleteUnused: ['banner'], acceptedLosses: accepted });
    expect(answer).toMatchObject({ ids: { updated: ['page'], deleted: [] }, kept: [{ id: 'banner', usage: { blocks } }] });
    expect(await names()).toEqual(['banner', 'page']);

    expect((await push([without], { deleteUnused: ['banner'] })).ids.deleted).toEqual(['banner']);
  });

  it('waits for a document being saved, by the push and in the app, and sees its new block', async () => {
    const page = schema('page', 'root', title, body('other'));
    const other = schema('other', 'node');
    await push([page, other, schema('banner', 'node')]);
    const id = await addDocument('home', 'page');
    const banner = (await admin.get(`/api/app/spaces/${spaceId}/schemas`))
      .json<{ id: string; name: string }[]>()
      .find(it => it.name === 'banner');
    /** Starts `work` while a document is being saved with a new block, and waits until it waits for that. */
    const during = async <T>(work: () => Promise<T>): Promise<T> => {
      await t.db.update(contents).set({ data: { _id: id, _schema: 'page' } }).where(eq(contents.id, id)); // prettier-ignore
      let started!: Promise<T>;
      await t.db.transaction(async tx => {
        await lockContents(tx, spaceId);
        const data = { _id: id, _schema: 'page', body: [block('banner')] } as never;
        await tx.update(contents).set({ data }).where(eq(contents.id, id));
        started = work();
        const waiting = sql`select 1 from pg_locks where locktype = 'advisory' and not granted`;
        await expect.poll(async () => (await t.db.execute(waiting)).rows.length).toBe(1);
      });
      return started;
    };

    const { kept } = await during(() => push([page, other], { deleteUnused: ['banner'] }));
    expect(kept).toMatchObject([{ id: 'banner', usage: { blocks: { count: 1 } } }]);
    expect((await during(() => admin.delete(`/api/app/spaces/${spaceId}/schemas/${banner!.id}`))).statusCode).toBe(409);
    expect(await names()).toEqual(['banner', 'other', 'page']);
  });

  it('deletes together what only each other uses, and keeps what a schema in use needs', async () => {
    const page = schema('page', 'root', title);
    await push([
      page,
      schema('list', 'node', body('list', 'item')),
      schema('item', 'node', body('list')),
      schema('landing', 'root', body('hero')),
      schema('hero', 'node', { name: 'color', kind: 'option', source: 'colors' }),
      colors,
    ]);
    await addDocument('sale', 'landing');

    expect(await leftOut(page)).toMatchObject([
      { id: 'colors', usage: { fields: [{ schema: 'hero', field: 'color' }] } },
      { id: 'hero', usage: { fields: [{ schema: 'landing', field: 'body' }] } },
      { id: 'item', usage: unused, onlyWith: ['list'] },
      { id: 'landing', usage: { contents: { count: 1 } }, onlyWith: [] },
      { id: 'list', usage: unused, onlyWith: ['item'] },
    ]);
    // One of the two alone is still used by the other.
    expect((await push([page], { deleteUnused: ['item'] })).kept).toMatchObject([{ id: 'item', usage: { fields: [{ schema: 'list' }] } }]);
    const { ids, kept } = await push([page], { deleteUnused: ['colors', 'hero', 'item', 'landing', 'list'] });
    expect(ids.deleted).toEqual(['item', 'list']);
    expect(kept.map(it => it.id)).toEqual(['colors', 'hero', 'landing']);
  });

  it('deletes nothing when the push is refused, or names a schema it also pushes', async () => {
    const page = schema('page', 'root', title);
    await push([page, schema('spare', 'node')]);
    await addDocument('home', 'page', { title: 'Hello' });

    const losing = await post('', { schemas: [schema('page', 'root')], deleteUnused: ['spare'] });
    expect(losing.statusCode).toBe(400);
    expect(losing.json()).toMatchObject({ details: { losses: [{ id: 'page' }] } });
    const both = await post('', { schemas: [page], deleteUnused: ['page'] });
    expect(both.statusCode).toBe(400);
    expect(both.body).toContain("Schema 'page' is in the push");
    expect(await names()).toEqual(['page', 'spare']);
  });

  it('is for the token of the space', async () => {
    management = newApiToken(TokenType.MANAGEMENT);
    expect((await post('/left-out', { schemas: [] })).statusCode).toBe(401);
  });
});
