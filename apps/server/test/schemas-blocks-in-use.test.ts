import type { SchemaField } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents } from '../src/infra/database/schema.js';
import { SchemaRepository } from '../src/modules/schemas/repositories/schema.repository.js';
import { api, createTestApp, TestApp, userWithAccess } from './test-app.js';

/**
 * A node no field lists any more is still in use while drafts hold its blocks, where the editor shows them (so each one
 * counted can be removed there): neither renamed nor deleted.
 */
describe('app API: a schema whose blocks sit in documents', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;
  let ids: Record<string, string>;

  const blockField = (name: string, schemas: string[]) => ({ name, kind: 'schemas', schemas }) as SchemaField;
  const banner = (more: Record<string, unknown> = {}) => ({ _id: newUuid(), _schema: 'banner', ...more });
  const usage = async (name: string) => (await admin.get(`${base}/${ids[name]}/usage`)).json();
  const setFields = async (name: string, fields: SchemaField[]) =>
    expect((await admin.put(`${base}/${ids[name]}`, { fields })).statusCode).toBe(200);

  async function addDocument(
    slug: string,
    data: Record<string, unknown>,
    parentId: string | null = null,
    space = spaceId,
  ): Promise<string> {
    const id = newUuid();
    await t.db.insert(contents).values({
      spaceId: space,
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

  // A space with `page.body` listing `card` only: `banner` was taken off the list, nothing refers to it.
  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json().id;
    base = `/api/app/spaces/${spaceId}/schemas`;
    ids = {};
    for (const [name, type] of [
      ['banner', 'node'],
      ['card', 'node'],
      ['page', 'root'],
    ])
      ids[name] = (await admin.post(base, { name, type })).json().id;
    await setFields('card', [blockField('items', ['card'])]);
    await setFields('page', [blockField('body', ['card'])]);
  });

  afterAll(() => t?.close());

  it('refuses to rename or delete it, saying in which documents, until the blocks are removed', async () => {
    const home = await addDocument('home', { body: [banner(), banner()] });
    const message = "Schema 'banner' is in use: blocks in 1 document: HOME (home)";

    // Two blocks in one document: one document.
    expect(await usage('banner')).toEqual({
      fields: [],
      contents: { count: 0, first: [] },
      blocks: { count: 1, first: [{ name: 'HOME', fullSlug: 'home' }] },
    });
    expect((await admin.put(`${base}/${ids['banner']}/name`, { name: 'promo' })).json()).toMatchObject({ statusCode: 409, message });
    expect((await admin.delete(`${base}/${ids['banner']}`)).json()).toMatchObject({ statusCode: 409, message });
    expect((await admin.get(`${base}/${ids['banner']}`)).json()).toMatchObject({ name: 'banner' });

    await t.db
      .update(contents)
      .set({ data: { _id: home, _schema: 'page' } })
      .where(eq(contents.id, home));
    expect((await admin.delete(`${base}/${ids['banner']}`)).statusCode).toBe(204);
  });

  it('checks again under the row lock, for blocks saved since the service checked', async () => {
    await addDocument('home', { body: [banner()] });
    const repository = t.app.get(SchemaRepository);
    const message = "Schema 'banner' is in use: blocks in 1 document: HOME (home)";

    await expect(repository.rename(spaceId, ids['banner'], 'promo')).rejects.toThrow(message);
    await expect(repository.delete(spaceId, ids['banner'])).rejects.toThrow(message);
  });

  it('finds blocks at any depth, inside a block of a deleted schema, and with the legacy schema key', async () => {
    await addDocument('nested', { body: [{ _id: 'c', _schema: 'card', items: [{ _id: 'd', _schema: 'card', items: [banner()] }] }] });
    await addDocument('gone', { body: [{ _id: 'g', _schema: 'gone', anything: [banner()] }] });
    await addDocument('legacy', { body: [{ _id: 'l', schema: 'banner' }] });

    expect((await usage('banner')).blocks).toEqual({
      count: 3,
      first: ['gone', 'legacy', 'nested'].map(slug => ({ name: slug.toUpperCase(), fullSlug: slug })),
    });
  });

  it('does not count what the editor does not show, other documents or another space', async () => {
    await addDocument('removed-field', { teaser: [banner()] });
    await addDocument('text', { body: [{ _id: 'c', _schema: 'card', title: 'banner' }] });
    const other = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id;
    await addDocument('elsewhere', { body: [banner()] }, null, other);

    expect((await usage('banner')).blocks).toEqual({ count: 0, first: [] });
    expect((await admin.delete(`${base}/${ids['banner']}`)).statusCode).toBe(204);
  });

  it('counts every document past one page of the search, and lists the first five by path', async () => {
    const folder = newUuid();
    await t.db.insert(contents).values({ spaceId, id: folder, kind: 'folder', name: 'A', slug: 'a' });
    const slugs = Array.from({ length: 205 }, (_, i) => `d-${String(i).padStart(3, '0')}`);
    // Added in reverse, so that the order is not the ids'.
    await t.db.insert(contents).values(
      slugs.toReversed().map(slug => ({
        spaceId,
        id: newUuid(),
        parentId: folder,
        kind: 'document' as const,
        name: slug,
        slug,
        schema: 'page',
        data: { _id: slug, _schema: 'page', body: [banner()] },
      })),
    );

    expect((await usage('banner')).blocks).toEqual({
      count: 205,
      first: slugs.slice(0, 5).map(slug => ({ name: slug, fullSlug: `a/${slug}` })),
    });
    expect((await admin.delete(`${base}/${ids['banner']}`)).json().message).toMatch(
      /^Schema 'banner' is in use: blocks in 205 documents: .* and 200 more$/,
    );
  });
});
