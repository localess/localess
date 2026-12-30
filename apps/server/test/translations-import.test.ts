import type { TranslationImport, TranslationImportCheckResult, TranslationImportResult } from '@localess/shared';
import { TRANSLATION_VALUE_MAX_LENGTH } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { translations } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { WebhookDispatcher } from '../src/shared/services/webhook-dispatcher.service.js';
import { S1, S2, UUID_V7 } from './ids.js';
import { api, buildDrafts, createTestApp, draftSnapshots, insertSpace, TestApp, userWithAccess } from './test-app.js';

describe('app API: importing one locale from a file', () => {
  let t: TestApp;
  let developer: ReturnType<typeof api>;
  const base = `/api/app/spaces/${S1}/translations`;

  beforeAll(async () => {
    t = await createTestApp();
    for (const id of [S1, S2]) {
      await insertSpace(t.db, {
        id,
        name: 'S',
        locales: [
          { id: 'en', name: 'English' },
          { id: 'de', name: 'German' },
        ],
      });
    }
    developer = api(t, await userWithAccess(t, 'developer@example.com', { role: 'developer' }));
  });

  afterAll(() => t?.close());

  const OLD = new Date('2026-01-01T00:00:00Z');

  beforeEach(async () => {
    vi.restoreAllMocks();
    await t.db.delete(translations);
    const row = (spaceId: string, key: string, locales: Record<string, string>) => ({
      ...{ id: newUuid(), spaceId, key, locales },
      ...{ createdAt: OLD, updatedAt: OLD },
    });
    await t.db
      .insert(translations)
      .values([
        row(S1, 'nav.home', { en: 'Home', de: 'Start' }),
        row(S1, 'nav.about', { en: 'About', de: 'Über uns' }),
        row(S1, 'nav.jobs', { en: 'Jobs' }),
        row(S1, 'legacy key', { en: 'Old', de: '' }),
        row(S2, 'nav.home', { de: 'Fremd' }),
      ]);
  });

  const values = { 'nav.new': 'Neu', 'nav.home': 'Startseite', 'nav.about': 'Über uns', 'nav.jobs': 'Stellen', 'legacy key': 'Alt' };
  const check = async (body: object) => developer.post(`${base}/import/check`, body);
  const run = async (body: Partial<TranslationImport> = {}) =>
    developer.post(`${base}/import`, { locale: 'de', values, replace: true, ...body });
  const rows = async (spaceId = S1) => {
    const all = await t.db.select().from(translations).where(eq(translations.spaceId, spaceId));
    return Object.fromEntries(all.map(it => [it.key, it]));
  };
  const texts = async (locale: string, spaceId = S1) =>
    Object.fromEntries(Object.entries(await rows(spaceId)).map(([key, it]) => [key, it.locales[locale]]));

  it('the check answers what would change, and writes nothing', async () => {
    const before = await rows();
    const response = await check({ locale: 'de', values: { ...values, 'not a key': 'x' } });
    expect(response.statusCode).toBe(200);
    expect(response.json<TranslationImportCheckResult>()).toEqual({
      changed: [{ key: 'nav.home', value: 'Start' }],
      added: ['nav.jobs', 'legacy key'],
      created: ['nav.new'],
      placeholders: [],
      invalid: ['not a key'],
    });
    expect(await rows()).toEqual(before);
  });

  it('the check names the texts with other placeholders than in the default locale, or than before in that one', async () => {
    const add = (key: string, locales: Record<string, string>) =>
      t.db.insert(translations).values({ id: newUuid(), spaceId: S1, key, locales });
    await add('pay', { en: 'Pay {amount} now', de: 'Jetzt {betrag} zahlen' });
    await add('hi', { en: 'Hi {{name}}' });
    await add('items', { en: '{count, plural, one {item} other {items}}' });
    await add('same', { en: 'Pay {amount}', de: 'Zahlen' });
    await add('only.german', { de: 'Von {von}' });
    const placeholders = async (locale: string, texts: Record<string, string>) =>
      (await check({ locale, values: texts })).json<TranslationImportCheckResult>().placeholders;

    expect(
      await placeholders('de', {
        pay: 'Zahle {amuont}',
        hi: 'Hallo',
        items: '{count, plural, one {Artikel} other {Artikel}}',
        // There already, not in the default locale, and not in the space: nothing to compare.
        same: 'Zahlen',
        'only.german': 'Bis {bis}',
        'brand.new': 'Neu {x}',
      }),
    ).toEqual([
      { key: 'pay', missing: ['{amount}'], unknown: ['{amuont}'] },
      { key: 'hi', missing: ['{{name}}'], unknown: [] },
    ]);
    expect(await placeholders('en', { pay: 'Pay now', hi: 'Hello {{name}}', 'only.german': 'From {from}' })).toEqual([
      { key: 'pay', missing: ['{amount}'], unknown: [] },
    ]);
  });

  it('writes the new and the changed texts of that locale, dropping the drafts, with one event and one webhook', async () => {
    await buildDrafts(t, S1);
    expect(await draftSnapshots(t.db, S1)).not.toEqual([]);
    const before = await rows();
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    const dispatch = vi.spyOn(t.app.get(WebhookDispatcher), 'dispatch');

    const response = await run();
    expect(response.statusCode).toBe(200);
    expect(response.json<TranslationImportResult>()).toEqual({ added: 3, replaced: 1 });

    expect(await texts('de')).toEqual(values);
    expect(await texts('en')).toEqual({
      ...{ 'nav.home': 'Home', 'nav.about': 'About', 'nav.jobs': 'Jobs', 'legacy key': 'Old' },
      'nav.new': undefined,
    });
    expect(await texts('de', S2)).toEqual({ 'nav.home': 'Fremd' });
    const after = await rows();
    expect(after['nav.new'].id).toMatch(UUID_V7);
    expect(after['nav.home'].id).toBe(before['nav.home'].id);
    // Only the rows it wrote are newer.
    expect(after['nav.home'].updatedAt.getTime()).toBeGreaterThan(OLD.getTime());
    expect(after['nav.home'].createdAt).toEqual(OLD);
    expect(after['nav.about']).toEqual(before['nav.about']);
    expect(await draftSnapshots(t.db, S1)).toEqual([]);
    expect(publish.mock.calls.map(it => it[0])).toEqual([{ spaceId: S1, entity: 'translations', op: 'updated' }]);
    expect(dispatch.mock.calls).toEqual([[S1, 'translation.changed']]);
  });

  it('without replace, adds the new texts only', async () => {
    expect((await run({ replace: false })).json()).toEqual({ added: 3, replaced: 0 });
    expect(await texts('de')).toEqual({ ...values, 'nav.home': 'Start' });
  });

  it('says and writes nothing when every text is there already', async () => {
    await run();
    const before = await rows();
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    const dispatch = vi.spyOn(t.app.get(WebhookDispatcher), 'dispatch');
    expect((await run()).json()).toEqual({ added: 0, replaced: 0 });
    expect((await run({ values: {} })).json()).toEqual({ added: 0, replaced: 0 });
    expect((await check({ locale: 'de', values })).json()).toEqual({ changed: [], added: [], created: [], placeholders: [], invalid: [] });
    expect(await rows()).toEqual(before);
    expect(publish).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('refuses new keys outside the key rule, naming them and writing nothing', async () => {
    const before = await rows();
    const response = await run({ values: { ...values, 'not a key': 'x', '1st': 'y' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toBe('Invalid translation keys: not a key, 1st');
    expect(await rows()).toEqual(before);
  });

  it('a failure while writing leaves nothing behind', async () => {
    const before = await rows();
    vi.spyOn(t.app.get(EventService), 'publish').mockRejectedValue(new Error('connection lost'));
    expect((await run()).statusCode).toBe(500);
    expect(await rows()).toEqual(before);
  });

  it('checks the locale, the texts and the space', async () => {
    for (const call of [check({ locale: 'fr', values }), run({ locale: 'fr' })]) {
      const response = await call;
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toBe('Not in space locales: fr');
    }
    for (const text of ['', 'x'.repeat(TRANSLATION_VALUE_MAX_LENGTH + 1)]) {
      expect((await run({ values: { 'nav.home': text } })).statusCode).toBe(400);
    }
    expect((await run({ replace: undefined })).statusCode).toBe(400);
    const unknown = `/api/app/spaces/${newUuid()}/translations/import`;
    expect((await developer.post(unknown, { locale: 'de', values, replace: true })).statusCode).toBe(404);
  });

  it('decides per key as it is written: without replace, a text saved after the check stays', async () => {
    expect((await check({ locale: 'de', values: { 'nav.jobs': 'Stellen' } })).json().added).toEqual(['nav.jobs']);
    await t.db
      .update(translations)
      .set({ locales: { en: 'Jobs', de: 'Karriere' } })
      .where(and(eq(translations.spaceId, S1), eq(translations.key, 'nav.jobs')));
    expect((await run({ values: { 'nav.jobs': 'Stellen' }, replace: false })).json()).toEqual({ added: 0, replaced: 0 });
    expect((await texts('de'))['nav.jobs']).toBe('Karriere');
    expect((await run({ values: { 'nav.jobs': 'Stellen' } })).json()).toEqual({ added: 0, replaced: 1 });
  });

  it('two imports of the same keys at once, in opposite order, both succeed and keep both locales', async () => {
    const keys = Array.from({ length: 2500 }, (_, i) => `bulk.k${i}`);
    const of = (order: string[], text: string) => Object.fromEntries(order.map(key => [key, `${text} ${key}`]));
    const [de, en] = await Promise.all([run({ values: of(keys, 'de') }), run({ locale: 'en', values: of([...keys].reverse(), 'en') })]);
    expect([de.json(), en.json()]).toEqual([
      { added: 2500, replaced: 0 },
      { added: 2500, replaced: 0 },
    ]);
    const all = await rows();
    for (const key of keys) expect(all[key].locales).toEqual({ de: `de ${key}`, en: `en ${key}` });
  });

  it('imports 50,000 keys within seconds', async () => {
    const many = Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`large.group${i % 500}.k${i}`, `Text number ${i}`]));
    const started = Date.now();
    expect((await run({ values: many })).json()).toEqual({ added: 50_000, replaced: 0 });
    expect((await check({ locale: 'de', values: many })).json()).toEqual({
      changed: [],
      added: [],
      created: [],
      placeholders: [],
      invalid: [],
    });
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 40_000);
});
