import { SchemaFieldKind, TokenType } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contentSnapshots, schemas, tokens } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { S1 } from './ids.js';
import { tokenRow } from './seed.js';
import { api, createTestApp, insertSpace, TestApp, userWithAccess } from './test-app.js';

/**
 * The path is the tree's: a rename or move rewrites `slug`, `fullSlug` and `parentSlug` in the published snapshots
 * under a new cv, and nothing else, so the body agrees with the path the CDN found it at.
 */
describe('a rename or move rewrites the path of published snapshots', () => {
  let t: TestApp;
  let editor: ReturnType<typeof api>;
  const base = `/api/app/spaces/${S1}/contents`;
  const TOKEN = newApiToken(TokenType.PREVIEW);

  const create = async (body: object): Promise<{ id: string }> => {
    const response = await editor.post(base, body);
    expect(response.statusCode, response.body).toBe(201);
    return response.json();
  };
  const save = (id: string, title: string) =>
    editor.put(`${base}/${id}/data`, { data: { _id: 'r', _schema: 'page', title }, assets: [], links: [], references: [] });
  /** The CDN's redirect to the current cv, then the body. */
  const cdn = async (path: string, query = '') => {
    const redirect = await t.request({ method: 'GET', url: `/api/cdn/v1/spaces/${S1}/contents/${path}?token=${TOKEN}${query}` });
    expect(redirect.statusCode, redirect.body).toBe(302);
    const body = await t.request({ method: 'GET', url: redirect.headers.location });
    return { location: redirect.headers.location as string, json: body.json() };
  };
  const published = (id: string) =>
    t.db
      .select()
      .from(contentSnapshots)
      .where(and(eq(contentSnapshots.contentId, id), eq(contentSnapshots.version, 'published')));

  let blog: { id: string };
  let year: { id: string };
  let hello: { id: string };
  let deep: { id: string };
  let draftOnly: { id: string };

  beforeAll(async () => {
    t = await createTestApp();
    await insertSpace(t.db, {
      id: S1,
      name: 'S',
      locales: [
        { id: 'en', name: 'English' },
        { id: 'de', name: 'German' },
      ],
      defaultLocale: { id: 'en', name: 'English' },
    });
    await t.db.insert(schemas).values({
      id: newUuid(),
      spaceId: S1,
      name: 'page',
      type: 'ROOT',
      fields: [{ name: 'title', kind: SchemaFieldKind.TEXT, translatable: true }],
    });
    await t.db.insert(tokens).values(tokenRow(S1, TokenType.PREVIEW, TOKEN, 't'));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'EDITOR' }));

    blog = await create({ kind: 'FOLDER', name: 'Blog', slug: 'blog' });
    year = await create({ kind: 'FOLDER', parentId: blog.id, name: '2026', slug: '2026' });
    await create({ kind: 'FOLDER', name: 'Archive', slug: 'archive' });
    hello = await create({ kind: 'DOCUMENT', parentId: blog.id, name: 'Hello', slug: 'hello', schema: 'page' });
    deep = await create({ kind: 'DOCUMENT', parentId: year.id, name: 'Deep', slug: 'deep', schema: 'page' });
    draftOnly = await create({ kind: 'DOCUMENT', parentId: blog.id, name: 'Draft', slug: 'draft', schema: 'page' });
    await save(hello.id, 'Published');
    await save(deep.id, 'Deep');
    for (const it of [hello, deep]) expect((await editor.post(`${base}/${it.id}/publish`)).statusCode).toBe(204);
  });

  afterAll(async () => {
    await t?.close();
  });

  it('a folder rename: every published document under it, by path and by id, in every locale, under a new cv', async () => {
    const before = await cdn(hello.id);
    const snapshotsBefore = await published(hello.id);
    // An unpublished edit, which the move must not publish.
    await save(hello.id, 'Not yet');

    expect((await editor.patch(`${base}/${blog.id}`, { slug: 'news' })).statusCode).toBe(200);

    const byPath = await cdn('slugs/news/hello');
    expect(byPath.json).toMatchObject({
      id: hello.id,
      slug: 'hello',
      fullSlug: 'news/hello',
      parentSlug: 'news',
      data: { title: 'Published' },
    });
    const byId = await cdn(hello.id);
    expect(byId.location).not.toBe(before.location);
    expect(byId.json).toMatchObject({ fullSlug: 'news/hello', parentSlug: 'news', data: { title: 'Published' } });
    expect((await cdn(hello.id, '&locale=de')).json).toMatchObject({ locale: 'de', fullSlug: 'news/hello' });
    expect((await cdn('slugs/news/2026/deep')).json).toMatchObject({ fullSlug: 'news/2026/deep', parentSlug: 'news/2026' });

    // Only the path and built_at changed; everything else, the key order included, is as published.
    const after = await published(hello.id);
    expect(after).toHaveLength(2);
    for (const snapshot of after) {
      const old = snapshotsBefore.find(it => it.locale === snapshot.locale)!;
      expect(snapshot.builtAt.getTime()).toBeGreaterThan(old.builtAt.getTime());
      expect(snapshot.data).toEqual({ ...old.data, fullSlug: 'news/hello', parentSlug: 'news' });
      expect(Object.keys(snapshot.data)).toEqual(Object.keys(old.data));
    }
  });

  it('a folder move under another folder', async () => {
    const archive = (await editor.get(`${base}?name=Archive`)).json().items[0];
    expect((await editor.patch(`${base}/${year.id}`, { parentId: archive.id })).statusCode).toBe(200);
    expect((await cdn(deep.id)).json).toMatchObject({ fullSlug: 'archive/2026/deep', parentSlug: 'archive/2026', data: { title: 'Deep' } });
    // A document outside the moved folder keeps its snapshot as it was.
    expect((await cdn(hello.id)).json.fullSlug).toBe('news/hello');
  });

  it("a document's own rename", async () => {
    expect((await editor.patch(`${base}/${hello.id}`, { slug: 'hi' })).statusCode).toBe(200);
    expect((await cdn('slugs/news/hi')).json).toMatchObject({ slug: 'hi', fullSlug: 'news/hi', data: { title: 'Published' } });
  });

  it('gives a never-published document no snapshot', async () => {
    expect((await editor.patch(`${base}/${blog.id}`, { slug: 'posts' })).statusCode).toBe(200);
    expect(await published(draftOnly.id)).toEqual([]);
    expect((await cdn('slugs/posts/hi')).json.fullSlug).toBe('posts/hi');
  });
});
