import type { AssetUsage, ContentData, SchemaField } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { assets, contents, contentSnapshots, schemas } from '../src/infra/database/schema.js';
import { AssetUsageRepository } from '../src/modules/assets/repositories/asset-usage.repository.js';
import { lockContents } from '../src/shared/data-rules/content-snapshots.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { api, createTestApp, type TestApp, userWithAccess } from './test-app.js';

/** One file in the place of another in every document, draft and published, and a save that brings in a file that is gone. */
describe('app API: replace a file', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;
  let hero: string;
  let summer: string;
  let dispatch: MockInstance<WebhookDispatcher['dispatch']>;

  const asset = (uri: string) => ({ kind: 'asset', uri });
  const url = (id: string) => `https://cms.example.com/api/cdn/v1/spaces/${spaceId}/assets/${id}`;
  const usage = async (id: string): Promise<AssetUsage> => (await editor.get(`${base}/assets/${id}/usage`)).json();
  const replace = (id: string, replacementId: string, remove = false, client = editor) =>
    client.post(`${base}/assets/${id}/replace`, { replacementId, remove });
  const exists = (id: string) => t.db.$count(assets, eq(assets.id, id));
  const row = async (id: string) => (await t.db.select().from(contents).where(eq(contents.id, id)))[0];
  const published = async (id: string) =>
    t.db
      .select()
      .from(contentSnapshots)
      .where(and(eq(contentSnapshots.contentId, id), eq(contentSnapshots.version, 'published')))
      .orderBy(contentSnapshots.locale);

  async function addAsset(name: string, values: Partial<typeof assets.$inferInsert> = {}): Promise<string> {
    const id = newUuid();
    const file = { extension: '.png', originalName: `${name}.png`, type: 'image/png', size: 1, md5: 'x' };
    await t.db.insert(assets).values({ id, spaceId, kind: 'file', name, ...file, ...values });
    return id;
  }

  async function addDocument(slug: string, data: Record<string, unknown>, parentId: string | null = null): Promise<string> {
    const id = newUuid();
    const document = { _id: id, _schema: 'page', ...data } as unknown as ContentData;
    await t.db
      .insert(contents)
      .values({ spaceId, id, parentId, kind: 'document', name: slug.toUpperCase(), slug, schema: 'page', data: document });
    return id;
  }

  const save = (id: string, data: Record<string, unknown>) =>
    editor.put(`${base}/contents/${id}/data`, { data: { _id: id, _schema: 'page', ...data } });
  const publish = async (id: string) => expect((await editor.post(`${base}/contents/${id}/publish`)).statusCode).toBeLessThan(300);

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
    viewer = api(t, await userWithAccess(t, 'viewer@example.com', { role: 'viewer' }));
    dispatch = vi.spyOn(t.app.get(WebhookDispatcher), 'dispatch');
  });

  beforeEach(async () => {
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json().id;
    base = `/api/app/spaces/${spaceId}`;
    expect((await admin.post(`${base}/locales`, { localeId: 'de' })).statusCode).toBeLessThan(300);
    const fields = [
      { name: 'title', kind: 'text' },
      { name: 'image', kind: 'asset', displayName: 'Cover', translatable: true },
      { name: 'gallery', kind: 'assets' },
      { name: 'text', kind: 'richtext' },
      { name: 'notes', kind: 'markdown' },
      { name: 'link', kind: 'link' },
      { name: 'body', kind: 'schemas', schemas: ['card'] },
    ] as SchemaField[];
    await t.db.insert(schemas).values([
      { id: newUuid(), spaceId, name: 'page', type: 'root', fields },
      { id: newUuid(), spaceId, name: 'card', type: 'node', fields: [{ name: 'image', kind: 'asset' }] as SchemaField[] },
    ]);
    hero = await addAsset('hero', { legacyId: 'oldFirestoreId000001', alt: 'Winter' });
    summer = await addAsset('summer', { alt: 'Summer' });
    dispatch.mockClear();
  });

  afterAll(() => t?.close());

  it('puts it in every draft: fields, languages, blocks, rich text, Markdown, links, also under its old id or in capitals', async () => {
    const other = await addAsset('other');
    const text = (uri: string, alt: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { asset: asset(uri), alt } }] });
    const all = (id: string, legacy: string, capitals: string, alt: string) => ({
      title: 'Home',
      image: asset(id),
      image_i18n_de: asset(legacy),
      gallery: [asset(other), asset(capitals)],
      text: text(id, alt),
      notes: `![${alt}](${url(id)}?w=200) ![Ours](${url(legacy)}) [PDF](${url(capitals)}/download) ![o](${url(other)})`,
      link: { kind: 'link', type: 'url', target: '_blank', uri: url(id) },
      body: [{ _id: 'c', _schema: 'card', image: asset(id) }],
      // Of a deleted field and a removed locale: not shown, and swapped all the same.
      removed: asset(id),
      image_i18n_fr: asset(id),
    });
    const home = await addDocument('home', all(hero, 'oldFirestoreId000001', hero.toUpperCase(), 'Winter'));
    const news = await addDocument('news', { image: asset(other) });

    expect((await replace(hero, summer)).statusCode).toBe(204);

    const after = await row(home);
    expect(after.data).toEqual({ _id: home, _schema: 'page', ...all(summer, summer, summer, 'Summer') });
    expect([...after.assets!].sort()).toEqual([other, summer].sort());
    expect((await row(news)).data).toMatchObject({ image: asset(other) });
    expect((await usage(hero)).documents.count).toBe(0);
    expect((await usage(summer)).documents.count).toBe(1);
    expect(await exists(hero)).toBe(1);
    expect(dispatch.mock.calls).toEqual([[spaceId, 'content.changed', { id: home, fullSlug: 'home' }]]);
  });

  it('puts it online at once in every language, and leaves other unpublished changes and the dates alone', async () => {
    const home = await addDocument('home', {});
    expect((await save(home, { title: 'Old', image: asset(hero), notes: `![Winter](${url(hero)})` })).statusCode).toBe(200);
    await publish(home);
    expect((await save(home, { title: 'New', image: asset(hero) })).statusCode).toBe(200);
    const [before, snapshots] = [await row(home), await published(home)];
    const token = (await admin.post(`${base}/tokens`, { name: 'Site', type: 'public' })).json().token as string;
    const site = async () => {
      const { headers } = await editor.get(`/api/cdn/v1/spaces/${spaceId}/contents/${home}?token=${token}&resolveAsset=true`);
      return (await editor.get(headers.location as string)).json();
    };
    dispatch.mockClear();

    expect((await replace(hero, summer)).statusCode).toBe(204);

    const after = await row(home);
    expect(after.data).toMatchObject({ title: 'New', image: asset(summer) });
    expect([after.updatedAt, after.publishedAt]).toEqual([before.updatedAt, before.publishedAt]);
    const now = await published(home);
    expect(now.map(it => it.locale)).toEqual(snapshots.map(it => it.locale));
    expect(now).toHaveLength(2);
    for (const [i, { data, builtAt }] of now.entries()) {
      expect(data.data).toMatchObject({ title: 'Old', image: asset(summer), notes: `![Summer](${url(summer)})` });
      expect(data.assets).toEqual([summer]);
      expect(Object.keys(data)).toEqual(Object.keys(snapshots[i].data));
      expect(Object.keys(data.data!)).toEqual(Object.keys(snapshots[i].data.data!));
      expect(builtAt.getTime()).toBeGreaterThan(snapshots[i].builtAt.getTime());
    }
    expect(await site()).toMatchObject({ data: { title: 'Old', image: asset(summer) }, assets: { [summer]: { name: 'summer' } } });
    expect(dispatch.mock.calls).toEqual([
      [spaceId, 'content.changed', { id: home, fullSlug: 'home' }],
      [spaceId, 'content.published', { id: home, fullSlug: 'home' }],
    ]);
  });

  it('changes only what is online when the draft no longer uses it', async () => {
    const home = await addDocument('home', { image: asset(hero) });
    await publish(home);
    expect((await save(home, { title: 'New' })).statusCode).toBe(200);
    dispatch.mockClear();

    expect((await replace(hero, summer, true)).statusCode).toBe(204);

    expect((await row(home)).data).not.toHaveProperty('image');
    expect((await published(home)).map(it => it.data.data)).toMatchObject([{ image: asset(summer) }, { image: asset(summer) }]);
    expect(dispatch.mock.calls).toEqual([[spaceId, 'content.published', { id: home, fullSlug: 'home' }]]);
    expect(await exists(hero)).toBe(0);
  });

  it('deletes it afterwards when asked, in the same step: if that fails, nothing is replaced', async () => {
    const home = await addDocument('home', { image: asset(hero) });
    const find = vi.spyOn(t.app.get(AssetUsageRepository), 'find').mockRejectedValueOnce(new Error('connection lost'));
    expect((await replace(hero, summer, true)).statusCode).toBe(500);
    find.mockRestore();
    expect((await row(home)).data).toMatchObject({ image: asset(hero) });
    expect(dispatch).not.toHaveBeenCalled();

    expect((await replace(hero, summer, true)).statusCode).toBe(204);
    expect((await row(home)).data).toMatchObject({ image: asset(summer) });
    expect(await exists(hero)).toBe(0);
    expect((await replace(hero, summer)).statusCode).toBe(404);
  });

  it('replaces a file imported without its content, but never with one', async () => {
    const missing = await addAsset('missing', { md5: null });
    const home = await addDocument('home', { image: asset(missing) });
    expect((await replace(hero, missing)).json()).toMatchObject({ statusCode: 400, message: 'No such file to replace it with' });
    expect((await replace(missing, hero)).statusCode).toBe(204);
    expect((await row(home)).data).toMatchObject({ image: asset(hero) });
  });

  it('refuses another kind of file, a folder, itself, another space and a viewer: nothing changes', async () => {
    const home = await addDocument('home', { image: asset(hero) });
    const pdf = await addAsset('terms', { extension: '.pdf', type: 'application/pdf' });
    const folder = await addAsset('Photos', { kind: 'folder', extension: null, originalName: null, type: null, size: null, md5: null });
    const two = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id as string;
    const foreign = await addAsset('foreign', { spaceId: two });
    const jpeg = await addAsset('photo', { extension: '.jpg', type: 'image/jpeg' });

    const refused = async (...args: Parameters<typeof replace>) => {
      const { statusCode, message } = (await replace(...args)).json();
      return [statusCode, message];
    };
    expect(await refused(hero, pdf)).toEqual([400, 'A file is replaced with one of the same kind: an image with an image']);
    expect(await refused(hero, folder)).toEqual([400, 'No such file to replace it with']);
    expect(await refused(hero, foreign)).toEqual([400, 'No such file to replace it with']);
    expect(await refused(hero, newUuid())).toEqual([400, 'No such file to replace it with']);
    expect(await refused(hero, hero)).toEqual([400, 'A file cannot be replaced with itself']);
    expect(await refused(folder, summer)).toEqual([400, 'Only a file is replaced']);
    expect((await refused(newUuid(), summer))[0]).toBe(404);
    expect((await refused(hero, summer, false, viewer))[0]).toBe(403);
    expect((await editor.post(`/api/app/spaces/${two}/assets/${hero}/replace`, { replacementId: foreign, remove: false })).statusCode).toBe(
      404,
    );
    for (const body of [{}, { replacementId: summer }, { replacementId: 'x', remove: true }, { replacementId: summer, remove: true, a: 1 }])
      expect((await editor.post(`${base}/assets/${hero}/replace`, body)).statusCode).toBe(400);
    expect((await row(home)).data).toMatchObject({ image: asset(hero) });
    expect(await exists(hero)).toBe(1);

    expect((await replace(hero, jpeg)).statusCode).toBe(204);
  });

  it('keeps the new file once where a gallery held both, online too, also under its old id', async () => {
    const autumn = await addAsset('autumn', { legacyId: 'oldFirestoreId000002' });
    const other = await addAsset('other');
    const home = await addDocument('home', {});
    const data = { image: asset(autumn), gallery: [asset(hero), asset(other), asset('oldFirestoreId000002')] };
    expect((await save(home, data)).statusCode).toBe(200);
    await publish(home);

    expect((await replace(hero, autumn, true)).statusCode).toBe(204);

    const gallery = [asset(autumn), asset(other)];
    expect((await row(home)).data).toMatchObject({ image: asset(autumn), gallery });
    for (const { data } of await published(home)) expect(data.data).toMatchObject({ image: asset(autumn), gallery });
  });

  it("is not held up by a long text of unclosed images, and leaves a block's own alt field alone", async () => {
    await t.db
      .update(schemas)
      .set({
        fields: [
          { name: 'asset', kind: 'asset' },
          { name: 'alt', kind: 'text' },
        ] as SchemaField[],
      })
      .where(and(eq(schemas.spaceId, spaceId), eq(schemas.name, 'card')));
    const card = { _id: 'c', _schema: 'card', alt: 'Winter' };
    const notes = `${'!['.repeat(500_000)} ![Winter](${url(hero)})`;
    const home = await addDocument('home', { body: [{ ...card, asset: asset(hero) }], notes });

    const before = performance.now();
    expect((await replace(hero, summer, true)).statusCode).toBe(204);
    expect(performance.now() - before).toBeLessThan(5_000);

    const after = (await row(home)).data as unknown as { body: unknown; notes: string };
    expect(after.body).toEqual([{ ...card, asset: asset(summer) }]);
    expect(after.notes.endsWith(` ![Summer](${url(summer)})`)).toBe(true);
  });

  it('reaches every document past one page of the search, online or not', async () => {
    const folder = newUuid();
    await t.db.insert(contents).values({ spaceId, id: folder, kind: 'folder', name: 'A', slug: 'a' });
    const ids: string[] = [];
    for (let i = 0; i < 205; i++) ids.push(await addDocument(`d-${i}`, { image: asset(hero) }, folder));
    for (const id of ids.slice(0, 55)) await publish(id);
    dispatch.mockClear();

    expect((await replace(hero, summer, true)).statusCode).toBe(204);

    expect((await usage(summer)).documents).toMatchObject({ count: 205, published: 55 });
    expect(await exists(hero)).toBe(0);
    const sent = dispatch.mock.calls as unknown[][];
    expect(sent.filter(it => it[1] === 'content.changed')).toHaveLength(205);
    expect(sent.filter(it => it[1] === 'content.published')).toHaveLength(55);
    expect(sent[0][2]).toMatchObject({ fullSlug: expect.stringMatching(/^a\/d-\d+$/) });
  });

  it('waits for a save that brings the file into use meanwhile, and replaces it there too', async () => {
    const home = await addDocument('home', {});
    let replacing: ReturnType<typeof replace> | undefined;
    await t.db.transaction(async tx => {
      await lockContents(tx, spaceId);
      replacing = replace(hero, summer, true);
      await new Promise(resolve => setTimeout(resolve, 200));
      const data = { _id: home, _schema: 'page', image: asset(hero) } as unknown as ContentData;
      await tx.update(contents).set({ data }).where(eq(contents.id, home));
    });
    expect((await replacing!).statusCode).toBe(204);
    expect((await row(home)).data).toMatchObject({ image: asset(summer) });
  });

  describe('a save with a file that is gone', () => {
    const gone = (fields: string) => ({
      statusCode: 409,
      message: `${fields}: the file was deleted meanwhile. Remove it or pick another one, then save again`,
    });

    it('is refused when it brings it in, naming the fields; the draft stays', async () => {
      const home = await addDocument('home', { title: 'Home', image: asset(hero) });
      expect((await replace(hero, summer, true)).statusCode).toBe(204);

      // The document was open meanwhile, with the file replaced.
      expect((await save(home, { title: 'Mine', image: asset(hero) })).json()).toMatchObject(gone("'Cover'"));
      const card = { _id: 'c', _schema: 'card', image: asset(hero) };
      const everywhere = { image_i18n_de: asset(hero), notes: `![](${url(newUuid())})`, body: [card] };
      expect((await save(home, everywhere)).json()).toMatchObject({ statusCode: 409 });
      expect((await save(home, { notes: `![](${url(hero)})` })).json()).toMatchObject(gone("'notes'"));
      expect((await row(home)).data).toMatchObject({ title: 'Home', image: asset(summer) });
      expect((await save(home, { title: 'Mine', image: asset(summer) })).statusCode).toBe(200);
    });

    it('is saved when the draft held it already, or the editor does not show it', async () => {
      const missing = newUuid();
      const home = await addDocument('home', { image: asset(missing) });
      expect((await save(home, { title: 'New', image: asset(missing), gallery: [asset(missing)] })).statusCode).toBe(200);
      expect((await save(home, { title: 'New', removed: asset(newUuid()) })).statusCode).toBe(200);
    });

    it("takes a file by its old id or in capitals, and any address that is not this space's", async () => {
      const home = await addDocument('home', {});
      const notes = `![](https://www.example.com/assets/logo) ![](${url(newUuid()).replace(spaceId, newUuid())}) ![](${url(hero.toUpperCase())})`;
      const data = { image: asset('oldFirestoreId000001'), gallery: [asset(hero.toUpperCase())], notes };
      expect((await save(home, data)).statusCode).toBe(200);
    });
  });
});
