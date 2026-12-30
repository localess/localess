import { TokenType, TRANSLATION_VALUE_MAX_LENGTH, type TranslationTranslateResult } from '@localess/shared';
import { HttpException } from '@nestjs/common';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tokens, translations, webhooks } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { IntegrationService } from '../src/shared/services/integration.service.js';
import { TranslateService } from '../src/shared/services/translate.service.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { fakeServer } from './fake-server.js';
import { S1, UUID_V7 } from './ids.js';
import { tokenRow } from './seed.js';
import { api, buildDrafts, createTestApp, createUser, draftSnapshots, insertSpace, TestApp, userWithAccess } from './test-app.js';

describe('app API: translations, machine translation, Unsplash', () => {
  let t: TestApp;
  let editor: ReturnType<typeof api>;
  let reader: ReturnType<typeof api>;
  let hooks: Awaited<ReturnType<typeof fakeServer>>;
  let unsplash: Awaited<ReturnType<typeof fakeServer>>;
  const base = `/api/app/spaces/${S1}/translations`;
  const TOKEN = newApiToken(TokenType.PREVIEW);

  beforeAll(async () => {
    hooks = await fakeServer(() => ({ status: 204, body: '' }));
    unsplash = await fakeServer(request => ({
      status: request.url?.includes('query=refused') ? 401 : 200,
      body: request.url?.startsWith('/search') ? { total: 1, results: [{ id: 'p1' }] } : [{ id: 'r1' }],
      headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '49' },
    }));
    t = await createTestApp({
      LOCALESS_WEBHOOK_ALLOW_INTERNAL: 'true',
      LOCALESS_TRANSLATE_PROVIDER: 'stub',
      UNSPLASH_API_KEY: 'unsplash-key',
      LOCALESS_UNSPLASH_API_URL: unsplash.url,
    });
    await insertSpace(t.db, {
      id: S1,
      name: 'S',
      locales: [
        { id: 'en', name: 'English' },
        { id: 'de', name: 'German' },
      ],
      defaultLocale: { id: 'en', name: 'English' },
    });
    await t.db.insert(tokens).values(tokenRow(S1, TokenType.PREVIEW, TOKEN, 't'));
    await t.db.insert(webhooks).values({
      id: newUuid(),
      spaceId: S1,
      name: 'h',
      url: `${hooks.url}/hook`,
      events: ['translation.changed', 'translation.published'],
      enabled: true,
    });
    editor = api(
      t,
      await userWithAccess(t, 'editor@example.com', {
        role: 'editor',
      }),
    );
    reader = api(t, await userWithAccess(t, 'reader@example.com', { role: 'viewer' }));
  });

  afterAll(async () => {
    await t?.close();
    await hooks?.close();
    await unsplash?.close();
  });

  beforeEach(async () => {
    await t.app.get(WebhookDispatcher).whenIdle();
    hooks.requests.length = 0;
  });

  const events = async () => {
    await t.app.get(WebhookDispatcher).whenIdle();
    return hooks.requests.map(it => JSON.parse(it.body).event);
  };
  const stored = async (key: string) =>
    (
      await t.db
        .select()
        .from(translations)
        .where(and(eq(translations.spaceId, S1), eq(translations.key, key)))
    )[0];
  // Routes take the row UUID; tests name translations by key.
  const ids: Record<string, string> = {};
  const url = (key: string) => `${base}/${ids[key]}`;

  describe('keys', () => {
    it('creates keys with a UUIDv7 id, refusing duplicates, with translation.changed, dropping the draft maps', async () => {
      await buildDrafts(t, S1);
      const response = await editor.post(base, { key: 'home.title', locales: { en: 'Welcome' }, labels: ['home'] });
      expect(response.statusCode).toBe(201);
      ids['home.title'] = response.json().id;
      expect(response.json()).toMatchObject({
        id: expect.stringMatching(UUID_V7),
        key: 'home.title',
        locales: { en: 'Welcome' },
        labels: ['home'],
      });
      expect(response.json()).not.toHaveProperty('updatedBy');
      // Plain text only: no type.
      expect(response.json()).not.toHaveProperty('type');
      expect(await draftSnapshots(t.db, S1)).toEqual([]);
      expect(await events()).toEqual(['translation.changed']);
      expect((await editor.post(base, { key: 'home.title', locales: {} })).statusCode).toBe(409);
      expect((await reader.post(base, { key: 'x', locales: {} })).statusCode).toBe(403);
      // Routes take the UUID, not the key.
      expect((await reader.get(`${base}/home.title`)).statusCode).toBe(404);
    });

    it('sets and removes one locale value without touching the others', async () => {
      await editor.put(`${url('home.title')}/locales/de`, { value: 'Willkommen' });
      expect((await stored('home.title')).locales).toEqual({ en: 'Welcome', de: 'Willkommen' });
      await editor.put(`${url('home.title')}/locales/de`, { value: '' });
      expect((await stored('home.title')).locales).toEqual({ en: 'Welcome' });
    });

    it("writes values only for the space's locales; removing a value is allowed for any locale", async () => {
      const refused = await editor.post(base, { key: 'stray', locales: { en: 'Hi', fr: 'Salut' } });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().message).toMatch(/fr/);
      expect((await reader.get(base)).json().items.map((it: { key: string }) => it.key)).not.toContain('stray');

      expect((await editor.put(`${url('home.title')}/locales/fr`, { value: 'Bienvenue' })).statusCode).toBe(400);
      expect((await stored('home.title')).locales).toEqual({ en: 'Welcome' });

      // A value left behind by a removed locale can still be cleared.
      await t.db
        .update(translations)
        .set({ locales: { en: 'Welcome', fr: 'Bienvenue' } })
        .where(eq(translations.id, ids['home.title']));
      expect((await editor.put(`${url('home.title')}/locales/fr`, { value: '' })).statusCode).toBe(200);
      expect((await stored('home.title')).locales).toEqual({ en: 'Welcome' });
    });

    it('updates labels and description, clearing them when empty', async () => {
      expect((await editor.patch(url('home.title'), { description: 'Hero heading' })).json()).toMatchObject({
        description: 'Hero heading',
      });
      expect((await editor.patch(url('home.title'), {})).json()).not.toHaveProperty('labels');
    });

    it('renames: a new key under the same id, refusing a taken key', async () => {
      ids['taken'] = (await editor.post(base, { key: 'taken', locales: { en: 'x' } })).json().id;
      expect((await editor.put(`${url('home.title')}/key`, { key: 'taken' })).statusCode).toBe(409);
      const renamed = (await editor.put(`${url('home.title')}/key`, { key: 'hero.title' })).json();
      expect(renamed).toMatchObject({ id: ids['home.title'], key: 'hero.title' });
      ids['hero.title'] = renamed.id;
      expect(await stored('home.title')).toBeUndefined();
    });

    it('refuses keys outside the key rule and values over the limit', async () => {
      for (const key of ['has space', 'trailing.', '1st', 'x'.repeat(151)]) {
        expect((await editor.post(base, { key, locales: { en: 'x' } })).statusCode).toBe(400);
        expect((await editor.put(`${url('hero.title')}/key`, { key })).statusCode).toBe(400);
      }
      const long = 'x'.repeat(TRANSLATION_VALUE_MAX_LENGTH + 1);
      expect((await editor.post(base, { key: 'long', locales: { en: long } })).statusCode).toBe(400);
      expect((await editor.put(`${url('hero.title')}/locales/en`, { value: long })).statusCode).toBe(400);
      expect((await stored('hero.title')).locales).toEqual({ en: 'Welcome' });
    });

    it('lists by key', async () => {
      expect((await reader.get(base)).json().items.map((it: { key: string }) => it.key)).toEqual(['hero.title', 'taken']);
    });
  });

  describe('publishing', () => {
    it('publishes every locale with default-locale filling, and the public API serves it', async () => {
      await editor.put(`${url('taken')}/locales/de`, { value: 'genommen' });
      await t.app.get(WebhookDispatcher).whenIdle();
      hooks.requests.length = 0;
      expect((await editor.post(`${base}/publish`)).statusCode).toBe(204);
      expect(await events()).toEqual(['translation.published']);

      const redirect = await t.request({ method: 'GET', url: `/api/cdn/v1/spaces/${S1}/translations/de?token=${TOKEN}` });
      const published = await t.request({ method: 'GET', url: redirect.headers.location });
      expect(published.json()).toEqual({ 'hero.title': 'Welcome', taken: 'genommen' });
    });

    it('requires TRANSLATION_PUBLISH', async () => {
      expect((await reader.post(`${base}/publish`)).statusCode).toBe(403);
    });
  });

  describe('machine translation (stub provider)', () => {
    const en2de = { sourceLocale: 'en', targetLocale: 'de' };
    const step = (body: object, user = editor) => user.post(`${base}/translate`, body);
    /** Every step, as the browser asks for them. */
    const translateLocale = async (params: object): Promise<TranslationTranslateResult[]> => {
      const steps: TranslationTranslateResult[] = [];
      let after: string | undefined;
      do {
        const response = await step({ ...params, after });
        expect(response.statusCode, response.body).toBe(200);
        steps.push(response.json());
        after = steps.at(-1)!.next;
      } while (after);
      return steps;
    };
    const addMany = (count: number, value: (i: number) => string) =>
      t.db
        .insert(translations)
        .values(Array.from({ length: count }, (_, i) => ({ id: newUuid(), spaceId: S1, key: `many.k${i}`, locales: { en: value(i) } })));
    const removeMany = () => t.db.delete(translations).where(and(eq(translations.spaceId, S1), like(translations.key, 'many.%')));

    it('translates and saves the keys missing the target, all of them with overwrite', async () => {
      expect(await translateLocale(en2de)).toEqual([{ translated: 1, failed: [], placeholders: [], processed: 1, remaining: 0 }]);
      expect((await stored('hero.title')).locales.de).toBe('Welcome : en -> de');
      expect((await stored('taken')).locales.de).toBe('genommen');
      expect((await events()).filter(it => it === 'translation.changed')).toHaveLength(1);
      // Nothing is missing any more: nothing written, no webhook.
      hooks.requests.length = 0;
      expect(await translateLocale(en2de)).toEqual([{ translated: 0, failed: [], placeholders: [], processed: 0, remaining: 0 }]);
      expect(await events()).toEqual([]);

      expect(await translateLocale({ ...en2de, overwrite: true })).toMatchObject([{ translated: 2, processed: 2 }]);
      expect((await stored('taken')).locales.de).toBe('x : en -> de');
    });

    it('goes on step by step: 50 keys each, one change event a step, the webhook once at the end', async () => {
      await addMany(120, i => `v${i}`);
      const publish = vi.spyOn(t.app.get(EventService), 'publish');
      const steps = await translateLocale(en2de);
      expect(steps.map(it => [it.translated, it.processed, it.remaining, !!it.next])).toEqual([
        [50, 50, 70, true],
        [50, 50, 20, true],
        [20, 20, 0, false],
      ]);
      expect(publish.mock.calls.filter(([event]) => event.entity === 'translations')).toHaveLength(3);
      publish.mockRestore();
      const rows = await t.db.select().from(translations).where(like(translations.key, 'many.%'));
      expect(rows.every(it => it.locales.de === `${it.locales.en} : en -> de`)).toBe(true);
      expect((await events()).filter(it => it === 'translation.changed')).toHaveLength(1);
      await removeMany();
    });

    it('takes no more text in a step than one provider request holds', async () => {
      await addMany(5, () => 'x'.repeat(9_500));
      expect((await translateLocale(en2de)).map(it => it.processed)).toEqual([2, 2, 1]);
      await removeMany();
    });

    it('keeps what the steps before saved when the provider stops, and says why', async () => {
      await addMany(70, i => `v${i}`);
      const first = (await step(en2de)).json<TranslationTranslateResult>();
      const service = t.app.get(TranslateService);
      const spy = vi
        .spyOn(service, 'translateItems')
        .mockRejectedValue(new HttpException({ statusCode: 424, message: 'Machine translation is unavailable.' }, 424));
      const second = await step({ ...en2de, after: first.next });
      spy.mockRestore();
      expect(second.statusCode).toBe(424);
      expect(second.json().message).toBe('Machine translation is unavailable.');
      const filled = async () =>
        (await t.db.select().from(translations).where(like(translations.key, 'many.%'))).filter(it => it.locales.de).length;
      expect(await filled()).toBe(50);
      // Started again, it does the rest.
      expect((await translateLocale(en2de)).map(it => it.translated)).toEqual([20]);
      expect(await filled()).toBe(70);
      await removeMany();
    });

    it('names the keys it could not translate, saves the others and goes on after them', async () => {
      const service = t.app.get(TranslateService);
      const spy = vi.spyOn(service, 'translateItems').mockImplementation(async items => ({
        items: items.slice(1).map(it => ({ id: it.id, content: '' })),
        failed: items.slice(0, 1).map(it => ({ id: it.id, reason: 'too long' })),
      }));
      const [result] = await translateLocale({ ...en2de, overwrite: true });
      spy.mockRestore();
      expect(result).toMatchObject({ translated: 0, processed: 2, remaining: 0 });
      expect(result.failed.map(it => it.reason)).toEqual(['too long', 'The provider answered no text.']);
      expect(result.failed.map(it => it.key).sort()).toEqual(['hero.title', 'taken']);
      expect((await stored('taken')).locales.de).toBe('x : en -> de');
    });

    it("names the texts it saved with other placeholders than the default locale's", async () => {
      const rows: { key: string; locales: Record<string, string> }[] = [
        { key: 'many.changed', locales: { en: 'Hi {name}, {count} left', de: 'Hallo {Name}, {count} übrig' } },
        { key: 'many.same', locales: { en: 'Hi {name}', de: 'Hallo {name}' } },
        { key: 'many.no-original', locales: { de: 'Nur {name}' } },
      ];
      await t.db.insert(translations).values(rows.map(it => ({ id: newUuid(), spaceId: S1, ...it })));
      const service = t.app.get(TranslateService);
      const spy = vi.spyOn(service, 'translateItems').mockImplementation(async items => ({
        items: items.map(it => ({ id: it.id, content: it.content.replace('{name}', '{nom}').replace('{Name}', '{Nom}') })),
        failed: [],
      }));
      const placeholders = async (params: object) => (await translateLocale({ ...params, overwrite: true })).flatMap(it => it.placeholders);

      // The provider changed them.
      const fromDefault = await placeholders(en2de);
      expect(fromDefault).toHaveLength(2);
      expect(fromDefault).toEqual(
        expect.arrayContaining([
          { key: 'many.changed', missing: ['{name}'], unknown: ['{nom}'] },
          { key: 'many.same', missing: ['{name}'], unknown: ['{nom}'] },
        ]),
      );
      const [changed] = await t.db.select().from(translations).where(eq(translations.key, 'many.changed'));
      expect(changed.locales.de).toBe('Hi {nom}, {count} left');
      // Into the default locale there is no original to compare with.
      expect(await placeholders({ sourceLocale: 'de', targetLocale: 'en' })).toEqual([]);
      spy.mockRestore();
      await removeMany();
    });

    it('without overwrite, keeps a target value typed while the provider translates', async () => {
      await t.db.insert(translations).values({ id: newUuid(), spaceId: S1, key: 'typed.meanwhile', locales: { en: 'Typed {name}' } });
      const service = t.app.get(TranslateService);
      const original = service.translateItems.bind(service);
      const spy = vi.spyOn(service, 'translateItems').mockImplementation(async (...args) => {
        await t.db
          .update(translations)
          .set({ locales: { en: 'Typed {name}', de: 'Von Hand' } })
          .where(and(eq(translations.spaceId, S1), eq(translations.key, 'typed.meanwhile')));
        const { items, failed } = await original(...args);
        return { items: items.map(it => ({ ...it, content: it.content.replace('{name}', '{nom}') })), failed };
      });
      // The provider changed the placeholder, but its text was not saved: nothing to check.
      expect(await translateLocale(en2de)).toMatchObject([{ translated: 0, placeholders: [], processed: 1 }]);
      spy.mockRestore();
      expect((await stored('typed.meanwhile')).locales.de).toBe('Von Hand');
    });

    it("translates only between the space's locales, for editors and up", async () => {
      for (const [source, target] of [
        ['en', 'fr'],
        ['fr', 'de'],
      ]) {
        const response = await step({ sourceLocale: source, targetLocale: target });
        expect(response.statusCode).toBe(400);
        expect(response.json().message).toBe('Not in space locales: fr');
      }
      expect((await stored('taken')).locales).not.toHaveProperty('fr');
      // Into itself it would replace the texts it translates from.
      const { locales } = await stored('taken');
      expect((await step({ sourceLocale: 'en', targetLocale: 'en', overwrite: true })).statusCode).toBe(400);
      expect((await stored('taken')).locales).toEqual(locales);
      expect((await step(en2de, reader)).statusCode).toBe(403);
      expect((await step({ ...en2de, after: 'x' })).statusCode).toBe(400);
      expect((await editor.post(`/api/app/spaces/${newUuid()}/translations/translate`, en2de)).statusCode).toBe(404);
    });

    it('translates single strings and batches for editors and up, not for a viewer', async () => {
      expect(
        (
          await editor.post(`/api/app/spaces/${S1}/translate`, {
            sourceLocale: 'en',
            targetLocale: 'de',
            content: '<p>Hi</p>',
            format: 'html',
          })
        ).json(),
      ).toEqual({
        content: '<p>Hi</p><p><em>en -&gt; de</em></p>',
      });
      expect(
        (
          await editor.post(`/api/app/spaces/${S1}/translate`, {
            sourceLocale: 'en',
            targetLocale: 'de',
            items: [{ id: 'a', content: 'One' }],
          })
        ).json(),
      ).toEqual({
        items: [{ id: 'a', content: 'One : en -> de' }],
        failed: [],
      });
      expect(
        (await reader.post(`/api/app/spaces/${S1}/translate`, { sourceLocale: 'en', targetLocale: 'de', content: 'x' })).statusCode,
      ).toBe(403);
    });
  });

  describe('Unsplash', () => {
    it('proxies search and random with the server-side key, passing rate limits through', async () => {
      const search = await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/search?query=cats&perPage=5&orientation=landscape`);
      expect(search.json()).toEqual({ limit: 50, remaining: 49, total: 1, results: [{ id: 'p1' }] });
      const request = unsplash.requests.at(-1)!;
      expect(request.headers.authorization).toBe('Client-ID unsplash-key');
      expect(new URL(request.url, unsplash.url).searchParams.get('orientation')).toBe('landscape');
      expect((await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/random`)).json()).toEqual({
        limit: 50,
        remaining: 49,
        results: [{ id: 'r1' }],
      });
      expect((await reader.get(`/api/app/spaces/${S1}/plugins/unsplash/random`)).statusCode).toBe(403);
    });

    it('refuses a search without a query (400) and answers 424 when Unsplash refuses the key', async () => {
      expect((await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/search`)).statusCode).toBe(400);
      expect((await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/search?orientation=round&query=cats`)).statusCode).toBe(400);
      const refused = await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/search?query=refused`);
      expect(refused.statusCode).toBe(424);
      expect(refused.json()).toMatchObject({ message: 'Unsplash is unavailable. Ask an admin to check Admin → Settings → Integrations.' });
    });
  });

  describe('key-value export', () => {
    let developer: ReturnType<typeof api>;
    beforeAll(async () => {
      developer = api(t, await userWithAccess(t, 'developer@example.com', { role: 'developer' }));
    });

    it("downloads one locale's draft values by key, without the keys that have none", async () => {
      await t.db.insert(translations).values([
        { id: newUuid(), spaceId: S1, key: 'kv.zeta', locales: { en: 'Z', de: 'Zett' } },
        { id: newUuid(), spaceId: S1, key: 'kv.alpha', locales: { en: 'A' } },
      ]);
      const response = await developer.get(`${base}/export/de`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toMatch(/attachment; filename="s-de.json"/);
      expect(response.headers['cache-control']).toBe('private, no-store');
      const values = response.json<Record<string, string>>();
      expect(values['kv.zeta']).toBe('Zett');
      expect(values).not.toHaveProperty('kv.alpha');
      expect(Object.keys(values)).toEqual([...Object.keys(values)].sort((a, b) => (Buffer.from(a) < Buffer.from(b) ? -1 : 1)));
    });

    it('has the keys without a value too with missing=true, as empty texts, flat and nested', async () => {
      await t.db.insert(translations).values([
        { id: newUuid(), spaceId: S1, key: 'miss.done', locales: { de: 'Fertig' } },
        { id: newUuid(), spaceId: S1, key: 'miss.open', locales: { en: 'Open' } },
        { id: newUuid(), spaceId: S1, key: 'miss.empty', locales: { de: '' } },
      ]);
      const missing = async (query: string) => (await developer.get(`${base}/export/de?${query}`)).json();
      expect(await missing('missing=true')).toMatchObject({ 'miss.done': 'Fertig', 'miss.open': '', 'miss.empty': '' });
      expect((await missing('format=nested&missing=true')).miss).toEqual({ done: 'Fertig', open: '', empty: '' });
      expect((await missing('format=nested&missing=false')).miss).toEqual({ done: 'Fertig' });
      expect((await developer.get(`${base}/export/de?missing=yes`)).statusCode).toBe(400);
    });

    it('nests the keys by their dots, without a key that is also a group', async () => {
      await t.db.insert(translations).values([
        { id: newUuid(), spaceId: S1, key: 'nest.save', locales: { de: 'Speichern' } },
        { id: newUuid(), spaceId: S1, key: 'nest.save.done', locales: { de: 'Gespeichert' } },
        { id: newUuid(), spaceId: S1, key: 'nest.title', locales: { de: 'Titel' } },
      ]);
      const response = await developer.get(`${base}/export/de?format=nested`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-disposition']).toMatch(/attachment; filename="s-de.json"/);
      expect(response.json().nest).toEqual({ save: { done: 'Gespeichert' }, title: 'Titel' });
      expect((await developer.get(`${base}/export/de?format=flat`)).json()).toMatchObject({ 'nest.save': 'Speichern' });
      expect((await developer.get(`${base}/export/de?format=csv`)).statusCode).toBe(400);
    });

    it('is for developers, and only for a locale of the space', async () => {
      expect((await editor.get(`${base}/export/de`)).statusCode).toBe(403);
      const unknown = await developer.get(`${base}/export/fr`);
      expect(unknown.statusCode).toBe(400);
      expect(unknown.json().message).toBe('Locale fr is not in the space locales.');
      expect((await developer.get(`/api/app/spaces/${newUuid()}/translations/export/de`)).statusCode).toBe(404);
    });
  });

  describe('deleting', () => {
    it('deletes one key, or all keys as a space admin', async () => {
      expect((await editor.delete(url('taken'))).statusCode).toBe(204);
      expect((await editor.delete(base)).statusCode).toBe(403);
      const admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
      expect((await admin.delete(base)).statusCode).toBe(204);
      expect((await reader.get(base)).json()).toMatchObject({ items: [], total: 0 });
    });
  });
});

describe('app API: without a translation provider or Unsplash key', () => {
  let t: TestApp;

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
  });

  afterAll(() => t?.close());

  it('answers 412 with an explanation, so the UI can tell the user why', async () => {
    const admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    expect((await admin.get('/api/config')).json().translate).toEqual({ enabled: false, sourceLocales: [], targetLocales: [] });
    expect((await admin.get(`/api/app/spaces/${S1}/translate/status`)).statusCode).toBe(404);
    const single = await admin.post(`/api/app/spaces/${S1}/translate`, { sourceLocale: 'en', targetLocale: 'de', content: 'x' });
    expect(single.statusCode).toBe(412);
    expect(single.json().message).toBe(
      'Machine translation is not set up. Ask an admin to connect DeepL or Google in Admin → Settings → Integrations.',
    );
    const batch = await admin.post(`/api/app/spaces/${S1}/translate`, {
      sourceLocale: 'en',
      targetLocale: 'de',
      items: [{ id: 'a', content: 'x' }],
    });
    expect(batch.statusCode).toBe(412);
    // Even with nothing to translate: the user learns translation is unavailable, not "0 translated".
    const locale = await admin.post(`/api/app/spaces/${S1}/translations/translate`, { sourceLocale: 'en', targetLocale: 'de' });
    expect(locale.statusCode).toBe(412);
    const unsplash = await admin.get(`/api/app/spaces/${S1}/plugins/unsplash/random`);
    expect(unsplash.statusCode).toBe(424);
    expect(unsplash.json().message).toBe('Unsplash is unavailable. Ask an admin to check Admin → Settings → Integrations.');
  });
});

describe('app API: Unsplash with a key saved in Admin → Settings', () => {
  let t: TestApp;
  let editor: ReturnType<typeof api>;
  let unsplash: Awaited<ReturnType<typeof fakeServer>>;
  let answer = 200;

  beforeAll(async () => {
    unsplash = await fakeServer(() => ({ status: answer, body: answer === 200 ? [{ id: 'r1' }] : { errors: ['invalid'] } }));
    t = await createTestApp({ LOCALESS_UNSPLASH_API_URL: unsplash.url });
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
    const admin = await createUser(t, { email: 'admin@example.com', role: 'admin' });
    await t.app.get(IntegrationService).save('unsplash', { apiKey: 'saved-key' }, 'unverified', admin.id);
  });

  afterAll(async () => {
    await t?.close();
    await unsplash?.close();
  });

  const status = async () => (await t.app.get(IntegrationService).findAll()).find(it => it.id === 'unsplash')?.status;

  it('calls Unsplash with the saved key and marks it verified', async () => {
    answer = 200;
    expect((await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/random`)).statusCode).toBe(200);
    expect(unsplash.requests.at(-1)?.headers.authorization).toBe('Client-ID saved-key');
    expect(await status()).toBe('verified');
  });

  it('marks the key rejected on a 401, and verified again on the next success', async () => {
    answer = 401;
    const refused = await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/random`);
    expect(refused.statusCode).toBe(424);
    expect(refused.json().message).toBe('Unsplash is unavailable. Ask an admin to check Admin → Settings → Integrations.');
    expect(await status()).toBe('rejected');
    answer = 200;
    await editor.get(`/api/app/spaces/${S1}/plugins/unsplash/random`);
    expect(await status()).toBe('verified');
  });
});
