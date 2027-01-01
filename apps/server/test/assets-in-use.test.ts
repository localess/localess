import type { AssetUsage, SchemaField } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { assets, contents, contentSnapshots, schemas } from '../src/infra/database/schema.js';
import { ContentRepository } from '../src/modules/contents/repositories/content.repository.js';
import { lockContents } from '../src/shared/data-rules/content-snapshots.js';
import { api, createTestApp, TestApp, userWithAccess } from './test-app.js';

/**
 * A file a document uses, in its draft where the editor shows it or in what is published, is not deleted, nor a folder
 * holding it, by anyone: the answer says where it is used.
 */
describe('app API: assets in use', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;

  const NOT_USED: AssetUsage = { documents: { count: 0, published: 0, first: [] }, files: { count: 0, first: [] } };
  const asset = (uri: string) => ({ kind: 'asset', uri });
  const usage = async (id: string): Promise<AssetUsage> => (await editor.get(`${base}/assets/${id}/usage`)).json();
  const remove = (id: string) => editor.delete(`${base}/assets/${id}`);
  const exists = (id: string) => t.db.$count(assets, eq(assets.id, id));

  async function addAsset(kind: 'file' | 'folder', name: string, parentId: string | null = null, legacyId?: string): Promise<string> {
    const id = newUuid();
    const file = { extension: '.png', originalName: `${name}.png`, type: 'image/png', size: 1, md5: 'x' };
    await t.db.insert(assets).values({ id, spaceId, kind, name, parentId, legacyId, ...(kind === 'file' ? file : {}) });
    return id;
  }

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
      data: { _id: id, _schema: 'page', ...data } as never,
    });
    return id;
  }

  const save = async (id: string, data: Record<string, unknown>) =>
    expect((await editor.put(`${base}/contents/${id}/data`, { data: { _id: id, _schema: 'page', ...data } })).statusCode).toBe(200);
  const publish = async (id: string) => expect((await editor.post(`${base}/contents/${id}/publish`)).statusCode).toBeLessThan(300);

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
  });

  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json().id;
    base = `/api/app/spaces/${spaceId}`;
    expect((await admin.post(`${base}/locales`, { localeId: 'de' })).statusCode).toBeLessThan(300);
    const fields = [
      { name: 'image', kind: 'asset', translatable: true },
      { name: 'text', kind: 'richtext' },
      { name: 'notes', kind: 'markdown' },
      { name: 'link', kind: 'link' },
      { name: 'body', kind: 'schemas', schemas: ['card'] },
    ] as SchemaField[];
    await t.db.insert(schemas).values([
      { id: newUuid(), spaceId, name: 'page', type: 'root', fields },
      { id: newUuid(), spaceId, name: 'card', type: 'node', fields: [{ name: 'image', kind: 'asset' }] as SchemaField[] },
    ]);
  });

  afterAll(() => t?.close());

  it('refuses to delete a file in use, for an admin too, saying in which documents; deletes it once it is taken out', async () => {
    const hero = await addAsset('file', 'hero');
    const home = await addDocument('home', { image: asset(hero) });
    const message = "Asset 'hero.png' is in use by 1 document: HOME (home)";

    expect(await usage(hero)).toEqual({
      documents: { count: 1, published: 0, first: [{ name: 'HOME', fullSlug: 'home' }] },
      files: { count: 1, first: [{ id: hero, name: 'hero', extension: '.png', type: 'image/png', documents: 1 }] },
    });
    expect((await remove(hero)).json()).toMatchObject({ statusCode: 409, message });
    expect((await admin.delete(`${base}/assets/${hero}`)).json()).toMatchObject({ statusCode: 409, message });
    expect(await exists(hero)).toBe(1);

    await save(home, {});
    expect(await usage(hero)).toEqual(NOT_USED);
    expect((await remove(hero)).statusCode).toBe(204);
    expect(await exists(hero)).toBe(0);
  });

  it('counts what is published, in any locale, until the document is published without it or unpublished', async () => {
    const hero = await addAsset('file', 'hero');
    const german = await addAsset('file', 'german');
    const home = await addDocument('home', { image: asset(hero), image_i18n_de: asset(german) });
    await publish(home);
    expect((await usage(hero)).documents).toEqual({ count: 1, published: 1, first: [{ name: 'HOME', fullSlug: 'home', published: true }] });

    await save(home, {});
    for (const id of [hero, german]) {
      expect((await usage(id)).documents).toEqual({
        count: 1,
        published: 1,
        first: [{ name: 'HOME', fullSlug: 'home', published: true, publishedOnly: true }],
      });
      expect((await remove(id)).statusCode).toBe(409);
    }

    await publish(home);
    expect((await remove(hero)).statusCode).toBe(204);

    await save(home, { image: asset(german) });
    await publish(home);
    await save(home, {});
    expect((await remove(german)).statusCode).toBe(409);
    expect((await editor.post(`${base}/contents/${home}/unpublish`)).statusCode).toBeLessThan(300);
    expect((await remove(german)).statusCode).toBe(204);
  });

  it('finds it in translations, blocks, links, rich text and Markdown, and under the id it had in Firebase', async () => {
    const hero = await addAsset('file', 'hero', null, 'oldFirestoreId000001');
    const url = (id: string) => `https://cms.example.com/api/cdn/v1/spaces/${spaceId}/assets/${id}`;
    await addDocument('block', { body: [{ _id: 'c', _schema: 'card', image: asset(hero) }] });
    await addDocument('link', { link: { kind: 'link', type: 'url', target: '_blank', uri: `${url(hero)}/download` } });
    await addDocument('markdown', { notes: `Hi ![Hero](${url(hero)}?w=200)` });
    await addDocument('old-markdown', { notes: `Hi ![Hero](${url('oldFirestoreId000001')})` });
    await addDocument('old-value', { image: asset('oldFirestoreId000001') });
    await addDocument('rich', { text: { type: 'doc', content: [{ type: 'image', attrs: { asset: asset(hero) } }] } });
    await addDocument('translated', { image_i18n_de: asset(hero) });

    const slugs = ['block', 'link', 'markdown', 'old-markdown', 'old-value', 'rich', 'translated'];
    const { count, first } = (await usage(hero)).documents;
    expect(count).toBe(slugs.length);
    expect(first.map(it => it.fullSlug)).toEqual(slugs.slice(0, 5));
  });

  it('finds an id in capitals, which is served all the same; an id from Firebase only as it was', async () => {
    const hero = await addAsset('file', 'hero');
    const old = await addAsset('file', 'old', null, 'oldFirestoreId000001');
    const url = (id: string) => `/api/cdn/v1/spaces/${spaceId}/assets/${id}`;
    const home = await addDocument('home', { notes: `![Hero](${url(hero.toUpperCase())}) ![Old](${url('OLDFIRESTOREID000001')})` });
    await addDocument('value', { image: asset(hero.toUpperCase()) });

    expect((await usage(hero)).documents.first.map(it => it.fullSlug)).toEqual(['home', 'value']);
    expect((await remove(hero)).statusCode).toBe(409);
    expect(await usage(old)).toEqual(NOT_USED);

    await publish(home);
    await save(home, {});
    expect((await usage(hero)).documents.first).toEqual([
      { name: 'HOME', fullSlug: 'home', published: true, publishedOnly: true },
      { name: 'VALUE', fullSlug: 'value' },
    ]);
  });

  it('counts a translation that a locale added again shows', async () => {
    const hero = await addAsset('file', 'hero');
    await addDocument('home', { image_i18n_fr: asset(hero) });
    expect(await usage(hero)).toEqual(NOT_USED);
    expect((await admin.post(`${base}/locales`, { localeId: 'fr' })).statusCode).toBeLessThan(300);
    expect((await remove(hero)).statusCode).toBe(409);
  });

  it('finds an address in published Markdown', async () => {
    const hero = await addAsset('file', 'hero');
    const home = await addDocument('home', { notes: `![Hero](/api/cdn/v1/spaces/${spaceId}/assets/${hero})` });
    await publish(home);
    await save(home, {});
    expect((await usage(hero)).documents.first).toMatchObject([{ publishedOnly: true }]);
  });

  it('does not count what nobody can take out or see: a deleted field, a removed locale, a bare id, another asset', async () => {
    const hero = await addAsset('file', 'hero');
    const other = await addAsset('file', 'other');
    await addDocument('removed-field', { teaser: asset(hero), body: [{ _id: 'c', _schema: 'card', teaser: asset(hero) }] });
    await addDocument('removed-locale', { image_i18n_fr: asset(hero) });
    await addDocument('bare', { notes: hero, image: asset(other) });
    const [published] = await t.db.select().from(contents).where(eq(contents.slug, 'removed-field'));
    await publish(published.id);

    expect(await usage(hero)).toEqual(NOT_USED);
    expect((await remove(hero)).statusCode).toBe(204);
  });

  it('refuses a folder with a file in use at any depth, naming the files; deletes it once they are moved out', async () => {
    const photos = await addAsset('folder', 'Photos');
    const year = await addAsset('folder', '2026', photos);
    const used = await addAsset('file', 'b', year);
    const alsoUsed = await addAsset('file', 'a', photos);
    const unused = await addAsset('file', 'c', photos);
    const outside = await addAsset('file', 'd');
    await addDocument('home', { image: asset(used), image_i18n_de: asset(alsoUsed) });
    await addDocument('news', { image: asset(used) });
    await addDocument('about', { image: asset(outside) });

    expect(await usage(photos)).toEqual({
      documents: {
        count: 2,
        published: 0,
        first: [
          { name: 'HOME', fullSlug: 'home' },
          { name: 'NEWS', fullSlug: 'news' },
        ],
      },
      files: {
        count: 2,
        first: [
          { id: alsoUsed, name: 'a', extension: '.png', type: 'image/png', parentId: photos, documents: 1 },
          { id: used, name: 'b', extension: '.png', type: 'image/png', parentId: year, documents: 2 },
        ],
      },
    });
    expect((await remove(photos)).json()).toMatchObject({
      statusCode: 409,
      message: "Folder 'Photos' holds 2 files (a.png, b.png) in use by 2 documents: HOME (home), NEWS (news)",
    });
    expect(await exists(unused)).toBe(1);

    for (const id of [used, alsoUsed]) expect((await editor.patch(`${base}/assets/${id}`, { parentId: null })).statusCode).toBe(200);
    expect((await remove(photos)).statusCode).toBe(204);
    expect(await exists(unused)).toBe(0);
    expect(await exists(used)).toBe(1);
  });

  it('refuses a folder with a file only a published version uses', async () => {
    const photos = await addAsset('folder', 'Photos');
    const hero = await addAsset('file', 'hero', photos);
    const home = await addDocument('home', { image: asset(hero) });
    await publish(home);
    await save(home, {});

    expect(await usage(photos)).toEqual({
      documents: { count: 1, published: 1, first: [{ name: 'HOME', fullSlug: 'home', published: true, publishedOnly: true }] },
      files: { count: 1, first: [{ id: hero, name: 'hero', extension: '.png', type: 'image/png', parentId: photos, documents: 1 }] },
    });
    expect((await remove(photos)).statusCode).toBe(409);
    await publish(home);
    expect((await remove(photos)).statusCode).toBe(204);
  });

  it('names the first five of many documents and files, past one page of the search', async () => {
    const photos = await addAsset('folder', 'Photos');
    const files: string[] = [];
    for (let i = 0; i < 7; i++) files.push(await addAsset('file', `f${i}`, photos));
    const folder = newUuid();
    await t.db.insert(contents).values({ spaceId, id: folder, kind: 'folder', name: 'A', slug: 'a' });
    const slugs = Array.from({ length: 205 }, (_, i) => `d-${String(i).padStart(3, '0')}`);
    for (const [i, slug] of slugs.toReversed().entries()) await addDocument(slug, { image: asset(files[i % 7]) }, folder);

    const found = await usage(photos);
    expect(found.documents).toEqual({
      count: 205,
      published: 0,
      first: slugs.slice(0, 5).map(slug => ({ name: slug.toUpperCase(), fullSlug: `a/${slug}` })),
    });
    expect(found.files.count).toBe(7);
    expect(found.files.first.map(it => it.name)).toEqual(['f0', 'f1', 'f2', 'f3', 'f4']);
    expect((await remove(photos)).json().message).toMatch(
      /^Folder 'Photos' holds 7 files \(f0\.png, .* and 2 more\) in use by 205 documents: .* and 200 more$/,
    );
  });

  it('waits for a save that brings it into use meanwhile, and refuses', async () => {
    const hero = await addAsset('file', 'hero');
    const home = await addDocument('home', {});
    let deleting: ReturnType<typeof remove> | undefined;
    await t.db.transaction(async tx => {
      await lockContents(tx, spaceId);
      deleting = remove(hero);
      await new Promise(resolve => setTimeout(resolve, 200));
      await tx
        .update(contents)
        .set({ data: { _id: home, _schema: 'page', image: asset(hero) } as never })
        .where(eq(contents.id, home));
    });
    expect((await deleting!).statusCode).toBe(409);
    expect(await exists(hero)).toBe(1);
  });

  it('waits for a publish that puts it online meanwhile, and refuses although the draft no longer uses it', async () => {
    const hero = await addAsset('file', 'hero');
    const home = await addDocument('home', { image: asset(hero) });
    const contentRepository = t.app.get(ContentRepository);
    let deleting: ReturnType<typeof remove> | undefined;
    await t.db.transaction(async tx => {
      await contentRepository.publish(spaceId, home, ['en'], tx);
      deleting = remove(hero);
      await new Promise(resolve => setTimeout(resolve, 200));
      await tx
        .update(contents)
        .set({ data: { _id: home, _schema: 'page' } })
        .where(eq(contents.id, home));
    });
    expect((await deleting!).statusCode).toBe(409);
    expect((await usage(hero)).documents.first).toEqual([{ name: 'HOME', fullSlug: 'home', published: true, publishedOnly: true }]);
  });

  it('leaves the published snapshots and another space alone', async () => {
    const hero = await addAsset('file', 'hero');
    const home = await addDocument('home', { image: asset(hero) });
    await publish(home);
    expect((await remove(hero)).statusCode).toBe(409);
    const snapshots = and(eq(contentSnapshots.contentId, home), eq(contentSnapshots.version, 'published'));
    expect(await t.db.$count(contentSnapshots, snapshots)).toBe(2);

    const two = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id;
    expect((await editor.get(`/api/app/spaces/${two}/assets/${hero}/usage`)).statusCode).toBe(404);
  });
});
