import { SchemaFieldKind } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { assets, contentVersions } from '../src/infra/database/schema.js';
import { transaction } from '../src/infra/database/transaction.js';
import { AssetMetadataRepository } from '../src/modules/assets/repositories/asset-metadata.repository.js';
import { moveContentVersions } from '../src/shared/data-rules/content-snapshots.js';
import { api, createTestApp, type TestApp, userWithAccess } from './test-app.js';

/**
 * The one `cv` of a space's documents per version (`content_versions`), seen from a site: a page with a link, a reference
 * and an image, read through a cache that keeps every versioned answer for good, as a CDN does for a week.
 */
describe('content versions: what a site gets through a cache', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;
  let token: string;
  let ids: Record<'home' | 'pricing' | 'ann' | 'other' | 'blog' | 'post', string>;
  let image: string;
  const cache = new Map<string, unknown>();

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
  });
  afterAll(() => t?.close());

  const ok = async (response: Promise<{ statusCode: number; body: string; json: <T>() => T }>) => {
    const it = await response;
    expect(it.statusCode, it.body).toBeLessThan(300);
    return it;
  };
  const save = (id: string, data: object) =>
    ok(admin.put(`${base}/contents/${id}/data`, { data: { _id: 'root', _schema: 'page', ...data } }));
  const publish = (id: string) => ok(admin.post(`${base}/contents/${id}/publish`));

  beforeEach(async () => {
    cache.clear();
    spaceId = (await ok(admin.post('/api/app/spaces', { name: 'Site' }))).json<{ id: string }>().id;
    base = `/api/app/spaces/${spaceId}`;
    const schema = (await ok(admin.post(`${base}/schemas`, { name: 'page', type: 'root' }))).json<{ id: string }>();
    await ok(
      admin.put(`${base}/schemas/${schema.id}`, {
        fields: [
          { name: 'title', kind: SchemaFieldKind.TEXT, translatable: true },
          { name: 'links', kind: SchemaFieldKind.LINK },
          { name: 'folder', kind: SchemaFieldKind.LINK },
          { name: 'author', kind: SchemaFieldKind.REFERENCE },
          { name: 'image', kind: SchemaFieldKind.ASSET },
        ],
      }),
    );
    const add = async (body: object) => (await ok(admin.post(`${base}/contents`, body))).json<{ id: string }>().id;
    const page = (slug: string, parentId?: string) => add({ kind: 'document', name: slug, slug, schema: 'page', parentId });
    const blog = await add({ kind: 'folder', name: 'Blog', slug: 'blog' });
    ids = {
      blog,
      home: await page('home'),
      pricing: await page('pricing'),
      ann: await page('ann'),
      other: await page('other'),
      post: await page('post', blog),
    };
    image = newUuid();
    await t.db.delete(assets); // the metadata of an earlier test's image would be read first
    await t.db.insert(assets).values({
      ...{ id: image, spaceId, kind: 'file', name: 'hero', originalName: 'hero.png', extension: '.png' },
      ...{ type: 'image/png', size: 10, md5: 'x', alt: 'Old alt', metadata: { width: 10, height: 10 } },
    });
    await save(ids.ann, { title: 'Ann', title_i18n_de: 'Anna' });
    const link = (uri: string) => ({ kind: 'link', type: 'content', target: '_self', uri });
    await save(ids.home, {
      title: 'Home',
      links: link(ids.pricing),
      folder: link(ids.post),
      author: { kind: 'reference', uri: ids.ann },
      image: { kind: 'asset', uri: image },
    });
    for (const id of [ids.ann, ids.pricing, ids.post, ids.other, ids.home]) await publish(id);
    token = (await ok(admin.post(`${base}/tokens`, { name: 'Site', type: 'preview' }))).json<{ token: string }>().token;
  });

  const home = (query = '') =>
    `/api/cdn/v1/spaces/${spaceId}/contents/slugs/home?token=${token}&resolveReference=true&resolveLink=true&resolveAsset=true${query}`;
  const cvOf = async (url: string) => {
    const response = await t.request({ method: 'GET', url });
    expect(response.statusCode, response.body).toBe(302);
    return response.headers.location as string;
  };
  interface Page {
    data: { title: string };
    links: Record<string, { name: string; fullSlug: string }>;
    references: Record<string, { data: { title: string } }>;
    assets: Record<string, { alt?: string; width?: number }>;
  }
  /** What a visitor gets: the redirect is asked for, a versioned answer the cache has is not. */
  const visit = async (query = ''): Promise<Page> => {
    const url = await cvOf(home(query));
    if (!cache.has(url)) {
      const response = await t.request({ method: 'GET', url });
      expect(response.statusCode, response.body).toBe(200);
      cache.set(url, response.json());
    }
    return cache.get(url) as Page;
  };

  it('a referenced document published again shows at once; not while it is only edited', async () => {
    expect((await visit()).references[ids.ann].data.title).toBe('Ann');
    const before = await cvOf(home());
    await save(ids.ann, { title: 'Ann Lee' });
    expect(await cvOf(home())).toBe(before);
    expect((await visit('&version=draft')).references[ids.ann].data.title).toBe('Ann Lee');
    await publish(ids.ann);
    expect((await visit()).references[ids.ann].data.title).toBe('Ann Lee');
  });

  it('a referenced or linked document taken down, or deleted, is gone at once', async () => {
    expect(Object.keys((await visit()).references)).toEqual([ids.ann]);
    await ok(admin.post(`${base}/contents/${ids.ann}/unpublish`));
    expect((await visit()).references).toEqual({});
    expect((await visit()).links).toHaveProperty(ids.pricing);
    await ok(admin.delete(`${base}/contents/${ids.pricing}`));
    expect((await visit()).links).not.toHaveProperty(ids.pricing);
    expect((await visit('&version=draft')).links).not.toHaveProperty(ids.pricing);
  });

  it('a link follows its page to a new name or address, also when a folder above it moves', async () => {
    expect((await visit()).links[ids.pricing].fullSlug).toBe('pricing');
    await ok(admin.patch(`${base}/contents/${ids.pricing}`, { name: 'Prices', slug: 'prices' }));
    expect((await visit()).links[ids.pricing]).toMatchObject({ name: 'Prices', fullSlug: 'prices' });
    expect((await visit()).links[ids.post].fullSlug).toBe('blog/post');
    await ok(admin.patch(`${base}/contents/${ids.blog}`, { name: 'News', slug: 'news' }));
    expect((await visit()).links[ids.post].fullSlug).toBe('news/post');
    expect((await visit('&version=draft')).links[ids.post].fullSlug).toBe('news/post');
  });

  it('an image replaced by another shows at once, on a page with other edits that wait for their publish', async () => {
    await save(ids.home, { title: 'Later', image: { kind: 'asset', uri: image } });
    expect(Object.keys((await visit()).assets)).toEqual([image]);
    const replacementId = newUuid();
    await t.db.insert(assets).values({
      ...{ id: replacementId, spaceId, kind: 'file', name: 'summer', originalName: 'summer.png', extension: '.png' },
      ...{ type: 'image/png', size: 10, md5: 'y', alt: 'Summer' },
    });
    await ok(admin.post(`${base}/assets/${image}/replace`, { replacementId, remove: true }));
    const page = await visit();
    expect(page.data).toMatchObject({ title: 'Home', image: { uri: replacementId } });
    expect(page.assets).toMatchObject({ [replacementId]: { alt: 'Summer' } });
    expect((await visit('&version=draft')).data).toMatchObject({ title: 'Later', image: { uri: replacementId } });
  });

  it('an image shows its new alt text and metadata, and stays as long as the published page shows it', async () => {
    expect((await visit()).assets[image]).toMatchObject({ alt: 'Old alt', width: 10 });
    await visit('&version=draft');
    await ok(admin.patch(`${base}/assets/${image}`, { name: 'hero', alt: 'New alt' }));
    expect((await visit()).assets[image].alt).toBe('New alt');
    expect((await visit('&version=draft')).assets[image].alt).toBe('New alt');

    // Read again in the background: the same metadata moves nothing, another does.
    const repository = t.app.get(AssetMetadataRepository);
    const read = async (metadata: Record<string, unknown>, version: number) =>
      expect((await repository.next(version, undefined, () => Promise.resolve(metadata)))?.id).toBe(image);
    const before = await cvOf(home());
    await read({ height: 10, width: 10 }, 1000);
    expect(await cvOf(home())).toBe(before);
    await read({ width: 20, height: 20 }, 1001);
    expect((await visit()).assets[image].width).toBe(20);

    await save(ids.home, { title: 'Home' });
    expect((await admin.delete(`${base}/assets/${image}`)).statusCode).toBe(409);
    expect((await visit()).assets[image].width).toBe(20);
    await publish(ids.home);
    await ok(admin.delete(`${base}/assets/${image}`));
    expect((await visit()).assets ?? {}).toEqual({});
  });

  it('a locale added or removed, or another default, changes what is answered at once', async () => {
    expect((await visit('&locale=de&version=draft')).references[ids.ann].data.title).toBe('Ann');
    await ok(admin.post(`${base}/locales`, { localeId: 'de' }));
    expect((await visit('&locale=de&version=draft')).references[ids.ann].data.title).toBe('Anna');
    for (const id of [ids.ann, ids.home]) await publish(id);
    expect((await visit('&locale=de')).references[ids.ann].data.title).toBe('Anna');
    await ok(admin.delete(`${base}/locales/de`));
    expect((await visit('&locale=de')).references[ids.ann].data.title).toBe('Ann');
  });

  it('what no visitor can see leaves the published version alone: saves, new or unpublished items, folders of files, schemas', async () => {
    const hidden = (await ok(admin.post(`${base}/contents`, { kind: 'document', name: 'Hidden', slug: 'hidden', schema: 'page' }))).json<{
      id: string;
    }>().id;
    const before = await cvOf(home());
    let draft = await cvOf(home('&version=draft'));
    const changed = async () => {
      const now = await cvOf(home('&version=draft'));
      expect(now).not.toBe(draft);
      draft = now;
    };
    await save(ids.other, { title: 'Edited' });
    await changed();
    await ok(admin.patch(`${base}/contents/${hidden}`, { name: 'Hidden 2', slug: 'hidden-2' }));
    await changed();
    await ok(admin.delete(`${base}/contents/${hidden}`));
    await changed();
    const folder = (await ok(admin.post(`${base}/assets/folders`, { name: 'Photos' }))).json<{ id: string }>().id;
    await ok(admin.patch(`${base}/assets/${folder}`, { name: 'Pictures' }));
    await ok(admin.delete(`${base}/assets/${folder}`));
    expect(await cvOf(home('&version=draft'))).toBe(draft);
    expect(await cvOf(home())).toBe(before);
  });

  it('every document of the space has the same version, another space its own', async () => {
    const cv = (location: string) => new URL(location, 'https://cms.example.com').searchParams.get('cv');
    const of = async (id: string) => cv(await cvOf(`/api/cdn/v1/spaces/${spaceId}/contents/${id}?token=${token}`));
    const all = await Promise.all([ids.home, ids.other, ids.post].map(of));
    expect(new Set(all).size).toBe(1);
    await publish(ids.other);
    expect(await of(ids.home)).not.toBe(all[0]);
    expect(await of(ids.home)).toBe(await of(ids.other));
    const now = await of(ids.home);
    const other = (await ok(admin.post('/api/app/spaces', { name: 'Second' }))).json<{ id: string }>().id;
    await transaction(t.db, undefined, tx => moveContentVersions(tx, other, { published: true }));
    expect(await of(ids.home)).toBe(now);
  });

  it('always moves ahead: within one millisecond, and when the clock was set back', async () => {
    const versions = async () =>
      Object.fromEntries(
        (await t.db.select().from(contentVersions).where(eq(contentVersions.spaceId, spaceId))).map(it => [
          it.version,
          it.changedAt.getTime(),
        ]),
      );
    const move = (published: boolean) => transaction(t.db, undefined, tx => moveContentVersions(tx, spaceId, { published }));
    const ahead = Date.now() + 60 * 60 * 1000;
    await t.db
      .update(contentVersions)
      .set({ changedAt: new Date(ahead) })
      .where(eq(contentVersions.spaceId, spaceId));
    await move(true);
    expect(await versions()).toEqual({ draft: ahead + 1, published: ahead + 1 });
    await move(false);
    expect(await versions()).toEqual({ draft: ahead + 2, published: ahead + 1 });
    await Promise.all(Array.from({ length: 5 }, () => move(true)));
    expect(await versions()).toEqual({ draft: ahead + 7, published: ahead + 6 });
  });
});
