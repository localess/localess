import { SchemaFieldKind } from '@localess/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { assets } from '../src/infra/database/schema.js';
import { api, createTestApp, TestApp, userWithAccess } from './test-app.js';

/** `POST …/contents/resolve`: what a live edit points to answers exactly what the CDN API resolves for a draft. */
describe('app API: contents resolve', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;
  let spaceId: string;
  let base: string;
  let token: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    viewer = api(t, await userWithAccess(t, 'viewer@example.com', { role: 'viewer' }));
    spaceId = (await admin.post('/api/app/spaces', { name: 'One' })).json().id;
    base = `/api/app/spaces/${spaceId}/contents`;
    expect((await admin.post(`/api/app/spaces/${spaceId}/locales`, { localeId: 'de' })).statusCode).toBeLessThan(300);
    const schema = await admin.post(`/api/app/spaces/${spaceId}/schemas`, { name: 'page', type: 'root' });
    const fields = [
      { name: 'title', kind: SchemaFieldKind.TEXT, translatable: true },
      { name: 'cta', kind: SchemaFieldKind.LINK },
      { name: 'author', kind: SchemaFieldKind.REFERENCE },
      { name: 'image', kind: SchemaFieldKind.ASSET },
    ];
    const updated = await admin.put(`/api/app/spaces/${spaceId}/schemas/${schema.json().id}`, { fields });
    expect(updated.statusCode, updated.body).toBe(200);
    for (const name of ['home', 'pricing', 'ann']) {
      ids[name] = (await admin.post(base, { kind: 'document', name, slug: name, schema: 'page' })).json().id;
    }
    ids.blog = (await admin.post(base, { kind: 'folder', name: 'Blog', slug: 'blog' })).json().id;
    ids.hero = newUuid();
    const image = { spaceId, kind: 'file', extension: '.png', type: 'image/png', size: 10, md5: null } as const;
    await t.db.insert(assets).values({
      ...image,
      id: ids.hero,
      name: 'hero',
      originalName: 'hero.png',
      alt: 'A mountain',
      metadata: { width: 20, height: 10 },
    });
    const saved = await admin.put(`${base}/${ids.ann}/data`, {
      data: { _id: 'ann', _schema: 'page', title: 'Ann', title_i18n_de: 'Anna', image: { kind: 'asset', uri: ids.hero } },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    token = (await admin.post(`/api/app/spaces/${spaceId}/tokens`, { name: 'Preview', type: 'preview' })).json().token;
  });

  afterAll(() => t?.close());

  const resolve = (body: object, user = admin) =>
    user.post(`${base}/resolve`, { locale: 'default', assets: [], links: [], references: [], ...body });

  it('answers unpublished documents, folders, references and files as the CDN API resolves them for a draft', async () => {
    const saved = await admin.put(`${base}/${ids.home}/data`, {
      data: {
        _id: 'home',
        _schema: 'page',
        cta: { kind: 'link', type: 'content', target: '_self', uri: ids.pricing },
        author: { kind: 'reference', uri: ids.ann },
        image: { kind: 'asset', uri: ids.hero },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    for (const locale of ['en', 'de']) {
      let url = `/api/cdn/v1/spaces/${spaceId}/contents/${ids.home}?version=draft&token=${token}&locale=${locale}&resolveLink&resolveReference&resolveAsset`;
      let served = await t.request({ method: 'GET', url });
      if (served.statusCode === 302 || served.statusCode === 301) {
        url = served.headers.location as string;
        served = await t.request({ method: 'GET', url });
      }
      const { links, references, assets: files } = served.json();
      const response = await resolve({ locale, links: [ids.pricing], references: [ids.ann], assets: [ids.hero] });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json(), locale).toEqual({ links, references, assets: files });
      expect(response.json().references[ids.ann].data.title).toBe(locale === 'de' ? 'Anna' : 'Ann');
      expect(response.json().links[ids.pricing]).toMatchObject({ fullSlug: 'pricing', kind: 'document' });
      expect(response.json().assets[ids.hero]).toMatchObject({ alt: 'A mountain', width: 20, height: 10 });
    }
  });

  it("reads the space's default locale for the editor's `default` and for a locale the space does not have", async () => {
    for (const locale of ['default', 'fr']) {
      const { references } = (await resolve({ locale, references: [ids.ann] })).json();
      expect(references[ids.ann]).toMatchObject({ locale: 'en', data: { title: 'Ann' } });
    }
  });

  it('leaves out what is not there: a deleted id, one that is no UUID, a folder as a reference, and anything of another space', async () => {
    const otherId = (await admin.post('/api/app/spaces', { name: 'Two' })).json().id;
    const all = [ids.pricing, ids.ann, ids.hero, ids.blog, newUuid(), 'legacyFirestoreId'];
    const other = await admin.post(`/api/app/spaces/${otherId}/contents/resolve`, {
      locale: 'en',
      links: all,
      references: all,
      assets: all,
    });
    expect(other.json()).toEqual({ links: {}, references: {}, assets: {} });
    const own = (await resolve({ links: all, references: all, assets: all })).json();
    expect(Object.keys(own.links).sort()).toEqual([ids.pricing, ids.ann, ids.blog].sort());
    expect(Object.keys(own.references).sort()).toEqual([ids.pricing, ids.ann].sort());
    expect(Object.keys(own.assets)).toEqual([ids.hero]);
  });

  it('is open to every role that can open the editor, and to nobody signed out', async () => {
    expect((await resolve({ links: [ids.pricing] }, viewer)).statusCode).toBe(200);
    const payload = { locale: 'en', assets: [], links: [], references: [] };
    const signedOut = await t.request({
      method: 'POST',
      url: `${base}/resolve`,
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      payload,
    });
    expect(signedOut.statusCode).toBe(401);
  });
});
