import { readFileSync } from 'node:fs';

import {
  type ContentData,
  extractContent,
  type Schema,
  type SchemaChangeLoss,
  type SchemaExport,
  type SchemaPushLosses,
  TokenType,
} from '@localess/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { contents, tokens } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { tokenRow } from './seed.js';
import { api, createTestApp, insertSpace, type TestApp, userWithAccess } from './test-app.js';

interface Scenario {
  name: string;
  before: SchemaExport[];
  change: SchemaExport[];
  documents: { slug: string; schema: string; data: Record<string, unknown> }[];
  losses: { schema: string; loss: SchemaChangeLoss; documents: string[] }[];
}

/** The scenarios of `packages/shared` (schema-loss.test.ts), where each loss is checked against `extractContent`. */
const scenarios = JSON.parse(
  readFileSync(new URL('../../../packages/shared/test/schema-loss.scenarios.json', import.meta.url), 'utf8'),
) as Scenario[];

const LOCALES = ['en', 'de'];

/**
 * Each scenario through both ways a schema changes, a push and the editor: what it is said to lose, then what the CDN
 * serves before and after it, each document published again.
 */
describe('schema changes and what the website gets', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;

  beforeAll(async () => {
    t = await createTestApp();
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
  });
  afterAll(() => t?.close());

  async function spaceWith({ before, documents }: Scenario) {
    const id = newUuid();
    await insertSpace(t.db, {
      id,
      name: 'Losses',
      locales: [
        { id: 'en', name: 'English' },
        { id: 'de', name: 'German' },
      ],
      defaultLocale: { id: 'en', name: 'English' },
    });
    const management = newApiToken(TokenType.MANAGEMENT);
    const site = newApiToken(TokenType.PUBLIC);
    await t.db.insert(tokens).values([tokenRow(id, TokenType.MANAGEMENT, management, 'cli'), tokenRow(id, TokenType.PUBLIC, site, 'site')]);
    const push = async <T>(schemas: SchemaExport[], path = '', acceptedLosses?: SchemaPushLosses[]) => {
      const url = `/api/management/v1/spaces/${id}/schemas${path}`;
      const response = await t.request({
        method: 'POST',
        url,
        headers: { authorization: `Bearer ${management}` },
        payload: { schemas, acceptedLosses },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json<T>();
    };
    await push(before);
    const rows = documents.map(({ slug, schema, data }) => {
      const _id = newUuid();
      const content = { _id, _schema: schema, ...data } as ContentData;
      return { spaceId: id, id: _id, kind: 'document' as const, name: slug, slug, schema, data: content };
    });
    await t.db.insert(contents).values(rows);
    /** Every document as the website gets it once it is published again, in every locale. */
    const published = async () => {
      const served: Record<string, unknown> = {};
      for (const it of rows) {
        expect((await admin.post(`/api/app/spaces/${id}/contents/${it.id}/publish`)).statusCode).toBeLessThan(300);
        for (const locale of LOCALES) {
          const url = `/api/cdn/v1/spaces/${id}/contents/${it.id}?token=${site}&locale=${locale}`;
          const redirect = await t.request({ method: 'GET', url });
          served[`${it.slug} ${locale}`] = (await t.request({ method: 'GET', url: redirect.headers.location })).json<{
            data: unknown;
          }>().data;
        }
      }
      return served;
    };
    /** The same by the function the losses were checked against (packages/shared). */
    const expected = (schemas: SchemaExport[]) => {
      const byName = new Map(schemas.map(it => [it.id, { ...it, name: it.id } as Schema]));
      return Object.fromEntries(
        rows.flatMap(it => LOCALES.map(locale => [`${it.slug} ${locale}`, extractContent(it.data, byName, locale)])),
      );
    };
    return { id, push, published, expected };
  }

  const expectedLosses = ({ losses }: Scenario): SchemaPushLosses[] =>
    [...new Set(losses.map(it => it.schema))].map(id => ({
      id,
      losses: losses
        .filter(it => it.schema === id)
        .map(it => ({
          ...it.loss,
          documents: { count: it.documents.length, first: it.documents.map(slug => ({ name: slug, fullSlug: slug })) },
        })),
    }));

  it.each(scenarios)('pushed: $name', async scenario => {
    const { push, published, expected } = await spaceWith(scenario);
    expect(await published()).toEqual(expected(scenario.before));

    const losses = await push<SchemaPushLosses[]>(scenario.change, '/losses');
    expect(losses).toEqual(expectedLosses(scenario));

    await push(scenario.change, '', losses);
    expect(await published()).toEqual(expected([...scenario.before, ...scenario.change]));
  });

  const isOneUpdate = ({ before, change }: Scenario) => change.length === 1 && before.some(it => it.id === change[0].id);

  it.each(scenarios.filter(isOneUpdate))('saved in the editor: $name', async scenario => {
    const { id, published, expected } = await spaceWith(scenario);
    const base = `/api/app/spaces/${id}/schemas`;
    const { id: name, ...change } = scenario.change[0];
    const stored = (await admin.get(base)).json<Schema[]>().find(it => it.name === name);

    const content = 'values' in change ? { values: change.values } : { fields: 'fields' in change ? change.fields : [] };
    const losses = await admin.post(`${base}/${stored?.id}/losses`, content);
    expect(losses.json()).toEqual(expectedLosses(scenario).flatMap(it => it.losses));

    const saved = await admin.put(`${base}/${stored?.id}`, { ...content, acceptedLosses: losses.json() });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(await published()).toEqual(expected([...scenario.before, ...scenario.change]));
  });
});
