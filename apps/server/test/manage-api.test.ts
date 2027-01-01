import { REQUEST_MAX_VALUES, type SchemaField, SchemaFieldKind, SchemaType, TokenType, WebhookEvent } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, MockInstance, vi } from 'vitest';

import serverPackage from '../package.json' with { type: 'json' };
import { newUuid } from '../src/infra/database/id.js';
import { contents, schemas, tokens, translations } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { SchemaRepository } from '../src/modules/schemas/repositories/schema.repository.js';
import { SchemaService } from '../src/modules/schemas/services/schema.service.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import type { SchemaPushPlan } from '../src/shared/utils/schema.utils.js';
import { S1, S2 } from './ids.js';
import { seedContent, seedSpace, seedTranslations, TOKEN_MANAGEMENT, TOKEN_PUBLIC, TOKEN_READ, tokenRow } from './seed.js';
import { buildDrafts, createTestApp, draftSnapshots, insertSpace, TestApp } from './test-app.js';

describe('management API', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await seedSpace(t);
    await seedContent(t);
    await seedTranslations(t);
  });

  afterAll(() => t?.close());

  const base = `/api/management/v1/spaces/${S1}`;
  /** `Authorization: Bearer <value>`; `null` sends no header. */
  const bearer = (value: string | null = TOKEN_MANAGEMENT): Record<string, string> => (value ? { authorization: `Bearer ${value}` } : {});
  const get = (url: string, value: string | null = TOKEN_MANAGEMENT) => t.request({ method: 'GET', url, headers: bearer(value) });
  const post = (url: string, payload: unknown, value: string | null = TOKEN_MANAGEMENT) =>
    t.request({ method: 'POST', url, payload: payload as object, headers: bearer(value) });
  const translation = async (key: string) =>
    (
      await t.db
        .select()
        .from(translations)
        .where(and(eq(translations.spaceId, S1), eq(translations.key, key)))
    )[0];

  it('refuses a body of more values than a request may hold, and changes nothing', async () => {
    const before = await t.db.select().from(translations).where(eq(translations.spaceId, S1));
    // Wrong ones: checking each took all the server's memory (5 MB of them).
    const response = await post(`${base}/translations/delete`, { keys: Array.from({ length: REQUEST_MAX_VALUES }, () => 1) });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ message: 'The request holds more than 100,000 values' });
    expect(await t.db.select().from(translations).where(eq(translations.spaceId, S1))).toEqual(before);
  });

  describe('reads', () => {
    it('describes the space', async () => {
      const response = await get(base);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        id: S1,
        name: 'Space',
        locales: [
          { id: 'en', name: 'English' },
          { id: 'de', name: 'German' },
        ],
        defaultLocale: { id: 'en', name: 'English' },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('generates an OpenAPI document from the schemas', async () => {
      const body = (await get(`${base}/open-api`)).json();
      expect(body.openapi).toMatch(/^3\./);
      expect(JSON.stringify(body.components)).toContain('page');
    });

    it('returns stored values for one locale without fallback filling', async () => {
      const response = await get(`${base}/translations/de`);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual({ greeting: 'Hallo' });
      const unknown = await get(`${base}/translations/fr`);
      expect(unknown.statusCode).toBe(400);
      expect(unknown.json()).toEqual({
        details: 'Locale fr is not in space locales',
        message: 'Locale not supported by this space',
        status: 'INVALID_ARGUMENT',
      });
    });

    it('ignores ?version: the stored values, whatever is asked', async () => {
      expect((await get(`${base}/translations/de?version=published`)).json()).toEqual({ greeting: 'Hallo' });
    });

    it('lists every key in byte order, whatever its form', async () => {
      await t.db.insert(translations).values({ id: newUuid(), spaceId: S1, key: 'Legacy key', locales: {} });
      const response = await get(`${base}/translations/keys`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual(['Legacy key', 'farewell', 'greeting', 'new.key']);
      await t.db.delete(translations).where(eq(translations.key, 'Legacy key'));
    });

    it('exports schemas without timestamps or nulls', async () => {
      expect((await get(`${base}/schemas`)).json()).toEqual([
        {
          id: 'page',
          type: 'root',
          fields: [
            { name: 'title', kind: 'text', translatable: true },
            { name: 'author', kind: 'reference' },
            { name: 'cta', kind: 'link' },
          ],
        },
      ]);
    });

    it.each([
      ['space id on the space route', '/api/management/v1/spaces/S1%2Fx'],
      ['space id on the translation values route', '/api/management/v1/spaces/S1%2Fx/translations/en'],
    ])('rejects a %s with 400 (ported)', async (_name, url) => {
      expect((await get(url)).statusCode).toBe(400);
    });
  });

  describe('translation actions', () => {
    const create = (values: unknown, value: string | null = TOKEN_MANAGEMENT) => post(`${base}/translations/de/create`, { values }, value);
    const update = (values: unknown) => post(`${base}/translations/de/update`, { values });
    const remove = (keys: unknown) => post(`${base}/translations/delete`, { keys });
    let dispatch: MockInstance<WebhookDispatcher['dispatch']>;
    let publish: MockInstance<EventService['publish']>;

    beforeAll(() => {
      dispatch = vi.spyOn(t.app.get(WebhookDispatcher), 'dispatch');
      publish = vi.spyOn(t.app.get(EventService), 'publish');
    });
    beforeEach(() => {
      dispatch.mockClear();
      publish.mockClear();
    });

    /** A write that changed something fires translation.changed and refreshes open editors, once; others notify nobody. */
    const expectNotified = (notified: boolean) => {
      if (notified) {
        expect(dispatch.mock.calls).toEqual([[S1, WebhookEvent.TRANSLATION_CHANGED]]);
        expect(publish.mock.calls.map(([event]) => event)).toEqual([{ spaceId: S1, entity: 'translations', op: 'updated' }]);
      } else {
        expect(dispatch).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      }
    };

    it('authenticates with the Bearer header only', async () => {
      expect((await create({}, null)).statusCode).toBe(401);
      expect((await post(`${base}/translations/de/create?token=${TOKEN_MANAGEMENT}`, { values: {} }, null)).statusCode).toBe(401);
      expect((await create({}, TOKEN_PUBLIC)).statusCode).toBe(401);
    });

    it('rejects a malformed space id (ported)', async () => {
      expect((await post('/api/management/v1/spaces/S1%2Fx/translations/en/create', {})).statusCode).toBe(400);
    });

    it('validates the body and the locale, writing nothing', async () => {
      const empty = await create({ 'brand.empty': '' });
      expect(empty.statusCode).toBe(400);
      expect(empty.json()).toMatchObject({ message: 'Bad request body', status: 'INVALID_ARGUMENT' });
      expect(empty.json().details.issues).toEqual([{ path: ['values', 'brand.empty'], message: expect.any(String) }]);
      expect((await update({ greeting: '' })).statusCode).toBe(400);
      const locale = await post(`${base}/translations/fr/create`, { values: {} });
      expect(locale.statusCode).toBe(400);
      expect(locale.json()).toMatchObject({ message: 'Locale not supported by this space' });
      expect((await post(`${base}/translations/fr/update`, { values: {} })).statusCode).toBe(400);
      expect((await remove([])).statusCode).toBe(400);
      expect(await translation('brand.empty')).toBeUndefined();
      expectNotified(false);
    });

    it('creates new keys only, skipping existing ones, and drops the draft maps', async () => {
      await buildDrafts(t, S1);
      const response = await create({ 'brand.new': 'Neu', greeting: 'x', farewell: 'x' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ message: '1 key created', keys: ['brand.new'], skipped: ['greeting', 'farewell'] });
      expect(await translation('brand.new')).toMatchObject({ locales: { de: 'Neu' } });
      expect((await translation('greeting')).locales).toEqual({ en: 'Hello', de: 'Hallo' });
      expect((await translation('farewell')).locales).toEqual({ en: 'Bye' });
      expect(await draftSnapshots(t.db, S1)).toEqual([]);
      expectNotified(true);
    });

    it('creates keys that differ only in case', async () => {
      expect((await create({ 'Brand.new': 'X' })).json()).toEqual({ message: '1 key created', keys: ['Brand.new'], skipped: [] });
      await t.db.delete(translations).where(eq(translations.key, 'Brand.new'));
    });

    it('refuses keys outside the key rule, naming them, and writes nothing', async () => {
      const response = await create({ 'ok.key': 'x', 'bad key': 'x', 'trailing.': 'x' });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        message: 'Invalid translation keys',
        status: 'INVALID_ARGUMENT',
        details: { keys: ['bad key', 'trailing.'] },
      });
      expect(await translation('ok.key')).toBeUndefined();
      expectNotified(false);
    });

    it('skips a key created concurrently instead of failing', async () => {
      const answers = await Promise.all([create({ 'race.key': 'A' }), create({ 'race.key': 'A' })]);
      expect(answers.map(it => it.statusCode)).toEqual([200, 200]);
      expect(answers.map(it => it.json()).sort((x, y) => y.keys.length - x.keys.length)).toEqual([
        { message: '1 key created', keys: ['race.key'], skipped: [] },
        { message: 'No keys created', keys: [], skipped: ['race.key'] },
      ]);
      await t.db.delete(translations).where(eq(translations.key, 'race.key'));
    });

    it('does not deadlock when two requests write the same keys in opposite order', async () => {
      const keys = Array.from({ length: 300 }, (_, i) => `order.k${String(i).padStart(3, '0')}`);
      const values = (list: string[], value: string) => Object.fromEntries(list.map(key => [key, value]));
      for (let round = 0; round < 3; round++) {
        const created = await Promise.all([create(values(keys, 'A')), create(values([...keys].reverse(), 'A'))]);
        expect(created.map(it => it.statusCode)).toEqual([200, 200]);
        expect(created.flatMap(it => it.json().keys).sort()).toEqual(keys);
        const updated = await Promise.all([update(values(keys, `B${round}`)), update(values([...keys].reverse(), `C${round}`))]);
        expect(updated.map(it => it.statusCode)).toEqual([200, 200]);
        const deleted = await Promise.all([remove(keys), remove([...keys].reverse())]);
        expect(deleted.map(it => it.statusCode)).toEqual([200, 200]);
        expect(deleted.flatMap(it => it.json().keys).sort()).toEqual(keys);
      }
    });

    it('creates, updates and deletes 20 000 keys in one request (more than one query can carry)', async () => {
      const keys = Array.from({ length: 20_000 }, (_, i) => `perf.k${i}`);
      const created = await create(Object.fromEntries(keys.map(key => [key, 'v'])));
      expect(created.statusCode).toBe(200);
      expect(created.json().keys).toHaveLength(20_000);
      const updated = await update(Object.fromEntries(keys.map(key => [key, 'w'])));
      expect(updated.statusCode).toBe(200);
      expect(updated.json().keys).toHaveLength(20_000);
      const deleted = await remove(keys);
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json().keys).toHaveLength(20_000);
      expect(deleted.json().message).toBe('20000 keys deleted');
    });

    it('says when there is nothing to create', async () => {
      expect((await create({ greeting: 'x' })).json()).toEqual({ message: 'No keys created', keys: [], skipped: ['greeting'] });
      expect((await create({})).json()).toEqual({ message: 'No keys created', keys: [], skipped: [] });
      expectNotified(false);
    });

    it('updates existing keys, filling a missing value, skipping unknown keys and equal values', async () => {
      await buildDrafts(t, S1);
      const response = await update({ greeting: 'Servus', farewell: 'Tschüss', unknown: 'x', 'brand.new': 'Neu' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ message: '2 keys updated', keys: ['greeting', 'farewell'], skipped: ['unknown', 'brand.new'] });
      expect((await translation('greeting')).locales).toEqual({ en: 'Hello', de: 'Servus' });
      expect((await translation('farewell')).locales).toEqual({ en: 'Bye', de: 'Tschüss' });
      expect(await translation('unknown')).toBeUndefined();
      expect(await draftSnapshots(t.db, S1)).toEqual([]);
      expectNotified(true);
    });

    it('updates a key whatever its form (imported keys are kept as they are)', async () => {
      await t.db.insert(translations).values({ id: newUuid(), spaceId: S1, key: 'legacy key', locales: { en: 'Old' } });
      expect((await update({ 'legacy key': 'Alt' })).json()).toEqual({ message: '1 key updated', keys: ['legacy key'], skipped: [] });
      expect((await translation('legacy key')).locales).toEqual({ en: 'Old', de: 'Alt' });
      await t.db.delete(translations).where(eq(translations.key, 'legacy key'));
    });

    it('says when there is nothing to update', async () => {
      expect((await update({ greeting: 'Servus' })).json()).toEqual({ message: 'No keys updated', keys: [], skipped: ['greeting'] });
      expectNotified(false);
    });

    it('is visible immediately in draft translations', async () => {
      const redirect = await get(`/api/cdn/v1/spaces/${S1}/translations/de?version=draft&token=${TOKEN_READ}`, null);
      const response = await get(redirect.headers.location as string, null);
      expect(response.json()).toMatchObject({ greeting: 'Servus', 'brand.new': 'Neu' });
    });

    it('deletes whole keys in every locale, skipping unknown ones', async () => {
      const response = await remove(['new.key', 'gone']);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ message: '1 key deleted', keys: ['new.key'], skipped: ['gone'] });
      expect(await translation('new.key')).toBeUndefined();
      expectNotified(true);
    });

    it('says when there is nothing to delete', async () => {
      expect((await remove(['gone'])).json()).toEqual({ message: 'No keys deleted', keys: [], skipped: ['gone'] });
      expectNotified(false);
    });

    // Fastify refuses a `__proto__` key before zod could drop it, so a sent key never goes missing from the answer.
    it('refuses a __proto__ key, writing nothing', async () => {
      const response = await t.request({
        method: 'POST',
        url: `${base}/translations/de/update`,
        payload: '{"values":{"__proto__":"x","greeting":"Proto"}}',
        headers: { ...bearer(), 'content-type': 'application/json' },
      });
      expect(response.statusCode).toBe(400);
      expect((await translation('greeting')).locales.de).not.toBe('Proto');
      expectNotified(false);
    });

    it('no longer has the single push route', async () => {
      expect((await post(`${base}/translations/de`, { type: 'add-missing', values: {} })).statusCode).toBe(404);
    });
  });

  describe('schema push', () => {
    const push = (payload: unknown) => post(`${base}/schemas`, payload);
    const card = { id: 'card', type: 'node', fields: [{ name: 'heading', kind: 'text' }] };
    const color = { id: 'color', type: 'enum', values: [{ name: 'Red', value: 'red' }] };
    let publish: MockInstance<EventService['publish']>;
    const events = () => publish.mock.calls.map(([event]) => event);
    const names = async () =>
      (await t.db.select({ name: schemas.name }).from(schemas).where(eq(schemas.spaceId, S1))).map(it => it.name).sort();

    beforeAll(() => {
      publish = vi.spyOn(t.app.get(EventService), 'publish');
    });
    beforeEach(() => {
      publish.mockClear();
    });

    it('creates new schemas, updates changed ones, keeps the rest, in one event', async () => {
      const page = { id: 'page', type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text', translatable: true }] };
      const response = await push({ schemas: [page, card, color] });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        message: 'Created 2, updated 1 schemas (0 unchanged)',
        counts: { created: 2, updated: 1, unchanged: 0, deleted: 0 },
        ids: { created: ['card', 'color'], updated: ['page'], deleted: [] },
        kept: [],
      });
      const rows = await t.db.select().from(schemas).where(eq(schemas.spaceId, S1));
      expect(rows.find(it => it.name === 'page')).toMatchObject({
        displayName: 'Page',
        fields: [{ name: 'title', kind: 'text', translatable: true }],
      });
      expect(rows.find(it => it.name === 'color')).toMatchObject({ type: 'enum', values: [{ name: 'Red', value: 'red' }], fields: null });
      expect(events()).toEqual([{ spaceId: S1, entity: 'schemas', op: 'updated' }]);
    });

    it('writes nothing and publishes nothing on a repeat push or an empty one', async () => {
      const repeat = await push({ schemas: [card] });
      expect(repeat.json()).toEqual({
        message: 'Created 0, updated 0 schemas (1 unchanged)',
        counts: { created: 0, updated: 0, unchanged: 1, deleted: 0 },
        ids: { created: [], updated: [], deleted: [] },
        kept: [],
      });
      expect((await push({ schemas: [] })).statusCode).toBe(200);
      expect(events()).toEqual([]);
    });

    it('keeps the schemas the push leaves out', async () => {
      await push({ schemas: [card] });
      expect(await names()).toEqual(['card', 'color', 'page']);
    });

    it('refuses the old type and dryRun keys, writing nothing', async () => {
      const fresh = { id: 'fresh', type: 'node' };
      for (const body of [
        { type: 'upsert', schemas: [fresh] },
        { dryRun: true, schemas: [fresh] },
      ]) {
        const response = await push(body);
        expect(response.statusCode).toBe(400);
        expect(response.json().message).toBe('Bad request body');
      }
      expect(await names()).toEqual(['card', 'color', 'page']);
      expect(events()).toEqual([]);
    });

    it('refuses fields that break a rule across fields, naming the schema', async () => {
      const page = { id: 'page', type: 'root', fields: [{ name: 'hero', kind: 'schema', schemas: ['gone'] }] };
      const response = await push({ schemas: [page] });
      expect(response.statusCode).toBe(400);
      expect(response.json().details).toEqual({ errors: ["Schema 'page': field 'hero' allows 'gone', which does not exist"] });
      expect(events()).toEqual([]);
    });

    it('refuses a range no value can satisfy, saying which, writing nothing', async () => {
      const tags = { id: 'tags', type: 'node', fields: [{ name: 'picked', kind: 'options', source: 'color', minValues: 3, maxValues: 1 }] };
      const response = await push({ schemas: [tags] });
      expect(response.statusCode).toBe(400);
      expect(response.json().details).toEqual({
        issues: [
          {
            path: ['schemas', 0, 'fields', 0, 'minValues'],
            message: 'Field minValues (3) is greater than maxValues (1): no value can satisfy both',
          },
        ],
      });
      expect(await names()).toEqual(['card', 'color', 'page']);
      expect(events()).toEqual([]);
    });

    it('stores the limits of lists and dates, gives them back, and refuses impossible ones', async () => {
      const fields = [
        { name: 'related', kind: 'references', minValues: 1, maxValues: 3 },
        { name: 'gallery', kind: 'assets', maxValues: 5 },
        { name: 'body', kind: 'schemas', schemas: ['card'], minValues: 2 },
        { name: 'day', kind: 'date', minDate: '2026-01-01', maxDate: '2026-12-31' },
        { name: 'starts', kind: 'datetime', minDate: '2026-01-01T09:00' },
      ];
      expect((await push({ schemas: [{ id: 'event', type: 'node', fields }] })).statusCode).toBe(200);
      const pulled = (await get(`${base}/schemas`)).json().find((it: { id: string }) => it.id === 'event');
      expect(pulled.fields).toEqual(fields);

      for (const [field, message] of [
        [{ ...fields[1], maxValues: -1 }, 'Field maxValues (-1) is negative'],
        [{ ...fields[3], minDate: '2026-02-30' }, 'Field minDate (2026-02-30) is not a date (YYYY-MM-DD)'],
        [{ ...fields[3], minDate: '2027-01-01' }, 'Field minDate (2027-01-01) is after maxDate (2026-12-31): no value can satisfy both'],
      ] as const) {
        const response = await push({ schemas: [{ id: 'event', type: 'node', fields: [field] }] });
        expect(response.statusCode).toBe(400);
        expect(response.json().details.issues[0].message).toBe(message);
      }
      await t.db.delete(schemas).where(eq(schemas.name, 'event'));
    });

    it('says which value is wrong, for a schema of a known type and a field of a known kind too', async () => {
      const field = (it: object) => ({ schemas: [{ id: 'page', type: 'root', fields: [it] }] });
      for (const [body, path, message] of [
        [{ schemas: [{ id: 'page', type: 'ROOT' }] }, 'schemas.0.type', 'Schema type must be one of: root, node, enum'],
        [field({ name: 'title', kind: 'TEXT' }), 'schemas.0.fields.0.kind', 'Field kind must be one of: text, '],
        [field({ name: 'title', kind: 'text', maxLength: 'x' }), 'schemas.0.fields.0.maxLength', 'expected number'],
        [field({ name: 'size', kind: 'option' }), 'schemas.0.fields.0.source', 'expected string'],
        [{ schemas: [{ id: 'localess-hero', type: 'node' }] }, 'schemas.0.id', 'Schema names starting with Localess are reserved'],
      ] as const) {
        const response = await push(body);
        expect(response.statusCode).toBe(400);
        const { issues } = response.json().details as { issues: { path: (string | number)[]; message: string }[] };
        expect(issues.map(it => it.path.join('.'))).toEqual([path]);
        expect(issues[0].message).toContain(message);
      }
      expect(events()).toEqual([]);
    });

    it('refuses a type change, writing nothing', async () => {
      const page = {
        id: 'page',
        type: 'root',
        fields: [
          { name: 'title', kind: 'text', translatable: true },
          { name: 'note', kind: 'text' },
        ],
      };
      const response = await push({ schemas: [page, { ...card, type: 'root' }] });
      expect(response.statusCode).toBe(400);
      expect(response.json().details).toEqual({
        errors: ["Schema 'card': its type is node and can't change to root. Use a new name, or delete the schema in the app first."],
      });
      const rows = await t.db.select().from(schemas).where(eq(schemas.spaceId, S1));
      expect(rows.find(it => it.name === 'card')?.type).toBe('node');
      expect(rows.find(it => it.name === 'page')?.fields).toEqual([{ name: 'title', kind: 'text', translatable: true }]);
      expect(events()).toEqual([]);
    });

    it('writes nothing when a referenced schema went since the plan', async () => {
      const plan = {
        creates: [{ id: 'teaser', type: SchemaType.NODE, fields: [{ name: 'tile', kind: SchemaFieldKind.SCHEMA, schemas: ['gone'] }] }],
        updates: [],
        unchanged: [],
        errors: [],
      } satisfies SchemaPushPlan;
      expect(await t.app.get(SchemaRepository).applyPushPlan(S1, plan, [], { accepted: [], locales: [], deleteUnused: [] })).toEqual({
        errors: ["Schema 'gone' was renamed or deleted meanwhile"],
        losses: [],
        deleted: [],
        kept: [],
      });
      expect(await names()).toEqual(['card', 'color', 'page']);
      expect(events()).toEqual([]);
    });

    it('writes nothing when a new name was taken since the plan', async () => {
      const plan = {
        creates: ['Card', 'color', 'fresh'].map(id => ({ id, type: SchemaType.NODE })),
        updates: [],
        unchanged: [],
        errors: [],
      } as SchemaPushPlan;
      const errors = [
        "Schema 'Card' takes the type name Card, as the schema 'card' does: use another name",
        "Schema 'color' was created meanwhile",
      ];
      expect(await t.app.get(SchemaRepository).applyPushPlan(S1, plan, [], { accepted: [], locales: [], deleteUnused: [] })).toEqual({
        errors,
        losses: [],
        deleted: [],
        kept: [],
      });
      expect(await names()).toEqual(['card', 'color', 'page']);
      expect(events()).toEqual([]);
    });

    it('answers 400 over HTTP when a referenced schema went between the plan and the write', async () => {
      // The plan passes (as if 'gone' existed when it was made); the write's lock finds it missing.
      const service = t.app.get(SchemaService);
      const planPush = service.planPush.bind(service);
      const spy = vi.spyOn(service, 'planPush').mockImplementation(async (...args) => {
        const plan = await planPush(...args);
        return plan && { ...plan, errors: [] };
      });
      try {
        const teaser = { id: 'teaser', type: 'node', fields: [{ name: 'tile', kind: 'schema', schemas: ['gone'] }] };
        const response = await push({ schemas: [teaser] });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toEqual({
          details: { errors: ["Schema 'gone' was renamed or deleted meanwhile"] },
          message: 'Referential integrity check failed',
          status: 'FAILED_PRECONDITION',
        });
      } finally {
        spy.mockRestore();
      }
      expect(await names()).toEqual(['card', 'color', 'page']);
      expect(events()).toEqual([]);
    });

    it('validates the body', async () => {
      const response = await push({ schemas: [{ id: 'x', type: 'root', fields: [{ name: 'n', kind: 'schema' }] }] });
      expect(response.statusCode).toBe(400);
    });
  });
  describe('what a push takes off the website', () => {
    const other = newUuid();
    const token = newApiToken(TokenType.MANAGEMENT);
    const url = `/api/management/v1/spaces/${other}/schemas`;
    const title = { name: 'title', kind: 'text' };
    const body = { name: 'body', kind: 'schemas', schemas: ['banner'] };
    const page = (...fields: object[]) => ({ id: 'page', type: 'root', fields });
    const losses = async (...pushed: object[]) => (await post(`${url}/losses`, { schemas: pushed }, token)).json();
    const stored = async () => (await get(url, token)).json();

    beforeAll(async () => {
      await insertSpace(t.db, { id: other, name: 'Losses', locales: [{ id: 'en', name: 'English' }] });
      await t.db.insert(tokens).values(tokenRow(other, TokenType.MANAGEMENT, token, 'management'));
      const banner = { id: 'banner', type: 'node', fields: [title] };
      expect((await post(url, { schemas: [banner, page(title, body)] }, token)).statusCode).toBe(200);
      await t.db.insert(contents).values({
        id: newUuid(),
        spaceId: other,
        kind: 'document',
        name: 'Home',
        slug: 'home',
        schema: 'page',
        data: { _id: 'r', _schema: 'page', title: 'Hi', body: [{ _id: 'b', _schema: 'banner', title: 'Sale' }] },
      });
    });

    it('answers the losses of each schema it updates, and writes nothing', async () => {
      const before = await stored();
      const documents = { count: 1, first: [{ name: 'Home', fullSlug: 'home' }] };

      expect(await losses(page(), { id: 'banner', type: 'node', fields: [] }, { id: 'fresh', type: 'node', fields: [title] })).toEqual([
        { id: 'banner', losses: [{ reason: 'field-removed', field: 'title', documents }] },
        {
          id: 'page',
          losses: [
            { reason: 'field-removed', field: 'title', documents },
            { reason: 'field-removed', field: 'body', documents },
          ],
        },
      ]);
      expect(await stored()).toEqual(before);
    });

    it('answers none for a push that loses nothing: a deprecated field is still there', async () => {
      expect(await losses()).toEqual([]);
      expect(
        await losses(page(body, { ...title, deprecated: true, deprecatedDescription: 'Use lead' }, { name: 'lead', kind: 'text' })),
      ).toEqual([]);
    });

    it('refuses a push whose losses were not accepted, saying which, and takes the answer of the check as accepted', async () => {
      const before = await stored();
      const schemas = [page(body), { id: 'banner', type: 'node', fields: [] }];
      const found = await losses(...schemas);
      const accepting = (acceptedLosses?: object[]) => post(url, { schemas, acceptedLosses }, token);

      const refused = await accepting();
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({
        status: 'FAILED_PRECONDITION',
        details: {
          errors: [
            "Schema 'banner': field 'title' goes, with content in 1 document: Home (home)",
            "Schema 'page': field 'title' goes, with content in 1 document: Home (home)",
          ],
          losses: found,
        },
      });
      // Only some of them: the rest is why.
      expect((await accepting(found.slice(1))).json().details.losses).toEqual(found.slice(0, 1));
      expect((await accepting([{ id: 'page', losses: [{ reason: 'lost' }] }])).statusCode).toBe(400);
      expect(await stored()).toEqual(before);

      expect((await accepting(found)).statusCode).toBe(200);
      expect((await stored()).find((it: { id: string }) => it.id === 'page').fields.map((it: { name: string }) => it.name)).toEqual([
        'body',
      ]);
      // Back again loses nothing.
      expect((await post(url, { schemas: [page(title, body), { id: 'banner', type: 'node', fields: [title] }] }, token)).statusCode).toBe(
        200,
      );
    });

    it('checks the token and the body as the push does', async () => {
      expect((await post(`${url}/losses`, { schemas: [] }, TOKEN_MANAGEMENT)).statusCode).toBe(401);
      const refused = await post(`${url}/losses`, { schemas: [{ id: 'page' }] }, token);
      expect(refused.statusCode).toBe(400);
      expect(refused.headers['cache-control']).toBe('no-store');
    });

    it('stores no message of what is not deprecated, so what the app shows and the code stay the same', async () => {
      const idle = { deprecated: false, deprecatedDescription: 'Use lead' };
      const colors = (extra: object) => ({ id: 'color', type: 'enum', values: [{ name: 'Red', value: 'red', ...extra }] });
      const pushed = { schemas: [{ ...page({ ...title, ...idle }, body), ...idle }, colors(idle)] };
      await post(url, pushed, token);

      expect(JSON.stringify(await stored())).not.toContain('eprecated');
      expect((await post(url, pushed, token)).json().counts).toMatchObject({ created: 0, updated: 0 });
    });

    it('refuses a deprecated field that is required, and says to take required off', async () => {
      const response = await post(url, { schemas: [page({ ...title, required: true, deprecated: true }, body)] }, token);
      expect(response.statusCode).toBe(400);
      const [issue] = response.json().details.issues as { path: (string | number)[]; message: string }[];
      expect(issue.path.at(-1)).toBe('required');
      expect(issue.message).toBe("A deprecated field can't be required: remove required");
    });

    it('takes a switch that is off as one left out: stored, given back and compared so, one stored before included', async () => {
      const off = { ...title, required: false, translatable: false };
      await post(url, { schemas: [page(title, body)] }, token);
      expect((await post(url, { schemas: [page(off, body)] }, token)).json().counts).toMatchObject({ unchanged: 1, updated: 0 });

      // Stored by an older version.
      const where = and(eq(schemas.spaceId, other), eq(schemas.name, 'page'));
      await t.db
        .update(schemas)
        .set({ fields: [off, body] as SchemaField[] })
        .where(where);
      expect((await stored()).find((it: { id: string }) => it.id === 'page').fields[0]).toEqual(title);
      expect((await post(url, { schemas: [page(title, body)] }, token)).json().counts).toMatchObject({ unchanged: 1, updated: 0 });
    });

    it('exports a deprecated field as it was pushed', async () => {
      const deprecated = { ...title, deprecated: true, deprecatedDescription: 'Use lead' };
      await post(url, { schemas: [page(deprecated, body)] }, token);

      expect((await stored()).find((it: { id: string }) => it.id === 'page').fields[0]).toEqual(deprecated);
    });
  });

  describe('authentication', () => {
    const unauthenticated = { message: 'Missing or invalid API token', status: 'UNAUTHENTICATED' };

    it.each([
      ['no header', {}],
      ['X-API-KEY', { 'x-api-key': TOKEN_MANAGEMENT }],
      ['another scheme', { authorization: `Basic ${TOKEN_MANAGEMENT}` }],
      ['a public token', { authorization: `Bearer ${TOKEN_PUBLIC}` }],
      ['a preview token', { authorization: `Bearer ${TOKEN_READ}` }],
      ['an unknown management token', { authorization: `Bearer ${newApiToken(TokenType.MANAGEMENT)}` }],
      ['two values', { authorization: `Bearer ${TOKEN_MANAGEMENT} ${TOKEN_MANAGEMENT}` }],
    ])('answers %s with 401, WWW-Authenticate: Bearer and no-store', async (_, headers) => {
      const response = await t.request({ method: 'GET', url: `${base}/schemas`, headers });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.json()).toEqual(unauthenticated);
    });

    describe('of a @localess/cli', () => {
      const asCli = (
        method: 'GET' | 'POST',
        url: string,
        version?: string,
        value: string | null = TOKEN_MANAGEMENT,
        agent = 'Localess-CLI-Client',
      ) =>
        t.request({
          method,
          url,
          headers: {
            ...bearer(value),
            'x-localess-agent': agent,
            ...(version === undefined ? {} : { 'x-localess-agent-version': version }),
          },
          ...(method === 'POST' ? { payload: { schemas: [] } } : {}),
        });

      it.each([
        ['GET', '/schemas'],
        ['GET', '/open-api'],
        ['GET', '/schemas/deprecated'],
        ['POST', '/schemas/losses'],
        ['POST', '/schemas/left-out'],
        ['POST', '/schemas'],
      ] as const)('before 5.4.0 refuses %s %s, naming the version to update to', async (method, path) => {
        for (const version of ['5.1.0', '5.3.9', '5.3.0-dev.20261230114409', '4.9.9']) {
          const response = await asCli(method, `${base}${path}`, version);
          expect(response.statusCode, version).toBe(426);
          expect(response.headers['cache-control']).toBe('no-store');
          expect(response.json()).toEqual({
            message: 'This endpoint needs Localess-CLI-Client 5.4.0 or later',
            status: 'FAILED_PRECONDITION',
            details: { agent: 'Localess-CLI-Client', minimumVersion: '5.4.0' },
          });
        }
        for (const version of ['5.4.0', '5.4.0-dev.1', '5.10.0', '10.0.0']) {
          expect((await asCli(method, `${base}${path}`, version)).statusCode, version).toBe(200);
        }
      });

      it('before 5.4.0 writes no schema, and keeps what is deprecated', async () => {
        const stored = () => t.db.select().from(schemas).where(eq(schemas.spaceId, S1)).orderBy(schemas.name);
        const page = (await stored()).find(it => it.name === 'page');
        await t.db.update(schemas).set({ deprecated: true }).where(eq(schemas.id, page!.id));
        const before = await stored();
        const response = await t.request({
          method: 'POST',
          url: `${base}/schemas`,
          headers: { ...bearer(), 'x-localess-agent': 'Localess-CLI-Client', 'x-localess-agent-version': '5.1.0' },
          payload: { schemas: [{ id: 'page', type: 'root', displayName: 'Changed', fields: page!.fields }] },
        });
        expect(response.statusCode).toBe(426);
        expect(await stored()).toEqual(before);
        await t.db.update(schemas).set({ deprecated: false }).where(eq(schemas.id, page!.id));
      });

      it('before 5.4.0 still reads the space and its translations', async () => {
        expect((await asCli('GET', base, '5.1.0')).statusCode).toBe(200);
        expect((await asCli('GET', `${base}/translations/de`, '5.1.0')).statusCode).toBe(200);
      });

      it('is served when it names no version, as another client is, and refused without a token first', async () => {
        expect((await asCli('GET', `${base}/schemas`)).statusCode).toBe(200);
        expect((await asCli('GET', `${base}/schemas`, 'main')).statusCode).toBe(200);
        expect((await asCli('GET', `${base}/schemas`, '5.1.0', TOKEN_MANAGEMENT, 'curl')).statusCode).toBe(200);
        expect((await asCli('GET', `${base}/schemas`, '5.1.0', null)).statusCode).toBe(401);
      });
    });

    it('ignores ?token=', async () => {
      expect((await get(`${base}/schemas?token=${TOKEN_MANAGEMENT}`, null)).statusCode).toBe(401);
    });

    it('accepts the scheme in any case', async () => {
      const response = await t.request({ method: 'GET', url: `${base}/schemas`, headers: { authorization: `bearer ${TOKEN_MANAGEMENT}` } });
      expect(response.statusCode).toBe(200);
    });

    it('does not accept a token from another space', async () => {
      await insertSpace(t.db, { id: S2, name: 'Other', locales: [{ id: 'en', name: 'English' }] });
      const other = newApiToken(TokenType.MANAGEMENT);
      await t.db.insert(tokens).values(tokenRow(S2, TokenType.MANAGEMENT, other, 'other'));
      expect((await get(`${base}/schemas`, other)).statusCode).toBe(401);
      expect((await get(`/api/management/v1/spaces/${S2}/schemas`, other)).statusCode).toBe(200);
    });

    it('answers a well-formed space id that is not a UUID with the usual 401, revealing nothing', async () => {
      const response = await get('/api/management/v1/spaces/Firestore20charsId01/schemas', null);
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect((await get('/api/management/v1/spaces/Firestore20charsId01/schemas')).statusCode).toBe(401);
    });

    it('answers a bad space id with 400 before checking the token', async () => {
      expect((await get('/api/management/v1/spaces/bad%2Fid/schemas', null)).statusCode).toBe(400);
    });

    it('marks every response no-store, errors included', async () => {
      expect((await get(base)).headers['cache-control']).toBe('no-store');
      expect((await get(`${base}/translations/fr`)).headers['cache-control']).toBe('no-store'); // 400
      expect((await post(`${base}/schemas`, { bad: true })).headers['cache-control']).toBe('no-store'); // 400
    });

    it.each([
      [
        'invalid JSON (400)',
        {
          method: 'POST',
          url: `/api/management/v1/spaces/${S1}/schemas`,
          payload: '{not json',
          headers: { 'content-type': 'application/json' },
        },
      ],
      [
        'an unsupported content type (415)',
        {
          method: 'POST',
          url: `/api/management/v1/spaces/${S1}/schemas`,
          payload: 'x',
          headers: { 'content-type': 'application/x-thing' },
        },
      ],
      ['an unknown route (404)', { method: 'GET', url: `/api/management/v1/spaces/${S1}/nothing-here` }],
    ] as const)('marks errors answered before the guard no-store too, and names the version: %s', async (_, request) => {
      const response = await t.request({ ...request, headers: { ...bearer(), ...('headers' in request ? request.headers : {}) } });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-localess-version']).toBe(serverPackage.version);
    });

    it("names the server's version on every response, refusals included", async () => {
      expect(serverPackage.version).toMatch(/^\d+\.\d+\.\d+/);
      const responses = [
        await get(base),
        await post(`${base}/translations/de/create`, { values: {} }),
        await get(`${base}/translations/fr`), // 400
        await get(base, null), // 401
      ];
      expect(responses.map(it => it.statusCode)).toEqual([200, 200, 400, 401]);
      for (const response of responses) expect(response.headers['x-localess-version']).toBe(serverPackage.version);
    });

    it('is not served on the pre-release /api/manage/v1 path, nor under /api/v1', async () => {
      expect((await get(`/api/manage/v1/spaces/${S1}/schemas`)).statusCode).toBe(404);
      expect((await get(`/api/v1/spaces/${S1}/schemas`)).statusCode).toBe(404);
      expect((await get(`/api/cdn/v1/spaces/${S1}/schemas`)).statusCode).toBe(404);
    });

    it('sends no CORS headers', async () => {
      const response = await t.request({ method: 'GET', url: `${base}/schemas`, headers: { ...bearer(), origin: 'https://site.example' } });
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('needs no X-Requested-With on POST (no cookie)', async () => {
      expect((await post(`${base}/translations/de/create`, { values: { greeting: 'x' } })).statusCode).toBe(200);
    });

    it('no longer serves the old dev-tools URLs', async () => {
      for (const path of ['', '/schemas', '/open-api', '/translations/de/values']) {
        expect((await get(`/api/cdn/v1/spaces/${S1}${path}?token=${TOKEN_MANAGEMENT}`, null)).statusCode).toBe(404);
      }
    });
  });
});
