import type { APIRequestContext } from '@playwright/test';

import type { AppApi } from '../support/app-api';
import { anonymousRequest, expect, test } from '../support/fixtures';

// The CLI's schema pull / push and the OpenAPI document. Pre-check → action (Management API) → post-check (what the
// App API stores, what the next export returns).
interface SchemaExportDto {
  id: string;
  type: 'root' | 'node' | 'enum';
  displayName?: string;
  fields?: { name: string; kind: string; displayName?: string; schemas?: string[] }[];
  [key: string]: unknown;
}

async function managementClient(api: AppApi, spaceId: string, playwright: Parameters<typeof anonymousRequest>[0], baseURL?: string) {
  const { token } = await api.createToken(spaceId, { name: 'CLI', type: 'management' });
  return anonymousRequest(playwright, baseURL, { Authorization: `Bearer ${token}` });
}

async function stored(
  api: AppApi,
  spaceId: string,
): Promise<Map<string, { name: string; displayName?: string; fields?: { name: string }[] }>> {
  const all = await api.get<{ name: string; displayName?: string; fields?: { name: string }[] }[]>(`/api/app/spaces/${spaceId}/schemas`);
  return new Map(all.map(it => [it.name, it]));
}

async function exported(client: APIRequestContext, spaceId: string): Promise<SchemaExportDto[]> {
  const response = await client.get(`/api/management/v1/spaces/${spaceId}/schemas`);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  return response.json();
}

function push(client: APIRequestContext, spaceId: string, data: { schemas: SchemaExportDto[]; deleteUnused?: string[] }) {
  return client.post(`/api/management/v1/spaces/${spaceId}/schemas`, { data });
}

const page = (fields: SchemaExportDto['fields'] = [{ name: 'title', kind: 'text', displayName: 'Title' }]): SchemaExportDto => ({
  id: 'page',
  type: 'root',
  displayName: 'Page',
  fields,
});

test.describe('Management API → schemas', () => {
  test('exports the schemas by name, without row ids or timestamps', async ({ api, space, playwright, baseURL }) => {
    await api.createSchema(space.id, { name: 'page', type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text' }] });
    await api.createSchema(space.id, { name: 'colors', type: 'enum' });
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      const schemas = await exported(client, space.id);
      expect(schemas.map(it => it.id).sort()).toEqual(['colors', 'page']);
      const pageExport = schemas.find(it => it.id === 'page')!;
      expect(pageExport).toMatchObject({ type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text' }] });
      for (const key of ['name', 'createdAt', 'updatedAt']) expect(pageExport).not.toHaveProperty(key);
      expect(pageExport.id).not.toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      await client.dispose();
    }
  });

  test('a push creates and updates; a repeat push reports them unchanged', async ({ api, space, playwright, baseURL }) => {
    await api.createSchema(space.id, { name: 'page', type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text' }] });
    await api.createSchema(space.id, { name: 'footer', type: 'node', displayName: 'Footer' });
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      const before = await exported(client, space.id);
      const footer = before.find(it => it.id === 'footer')!;
      const schemas = [
        page([
          { name: 'title', kind: 'text' },
          { name: 'summary', kind: 'textarea' },
        ]),
        footer,
        { id: 'card', type: 'node', displayName: 'Card' } as SchemaExportDto,
      ];

      // Action 1: the push. Post-check: the answer, the App API and the next export.
      const real = await push(client, space.id, { schemas });
      expect(real.status(), await real.text()).toBe(200);
      expect(await real.json()).toEqual({
        message: 'Created 1, updated 1 schemas (1 unchanged)',
        counts: { created: 1, updated: 1, unchanged: 1, deleted: 0 },
        ids: { created: ['card'], updated: ['page'], deleted: [] },
        kept: [],
      });
      const after = await stored(api, space.id);
      expect([...after.keys()].sort()).toEqual(['card', 'footer', 'page']);
      expect(after.get('page')?.fields?.map(it => it.name)).toEqual(['title', 'summary']);
      expect((await exported(client, space.id)).find(it => it.id === 'card')).toMatchObject({ type: 'node', displayName: 'Card' });

      // Action 2: the same push again. Post-check: nothing changes.
      expect(await (await push(client, space.id, { schemas })).json()).toMatchObject({
        counts: { created: 0, updated: 0, unchanged: 3 },
      });
    } finally {
      await client.dispose();
    }
  });

  test('a push keeps the schemas it leaves out', async ({ api, space, playwright, baseURL }) => {
    await api.createSchema(space.id, { name: 'page', type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text' }] });
    await api.createSchema(space.id, { name: 'legacy', type: 'node' });
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      // Action: push only page. Post-check: legacy is still there.
      const response = await push(client, space.id, { schemas: [page()] });
      expect(response.status(), await response.text()).toBe(200);
      expect([...(await stored(api, space.id)).keys()].sort()).toEqual(['legacy', 'page']);
      expect((await exported(client, space.id)).map(it => it.id).sort()).toEqual(['legacy', 'page']);
    } finally {
      await client.dispose();
    }
  });

  test('a push deletes the schemas it names that nothing uses, and never one in use', async ({ api, space, playwright, baseURL }) => {
    await api.createSchema(space.id, { name: 'page', type: 'root', displayName: 'Page', fields: [{ name: 'title', kind: 'text' }] });
    const landing = [{ name: 'title', kind: 'text' }];
    await api.createSchema(space.id, { name: 'landing', type: 'root', displayName: 'Landing', fields: landing });
    await api.createSchema(space.id, { name: 'legacy', type: 'node' });
    await api.createDocument(space.id, { name: 'Home', slug: 'home', schema: 'landing' });
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      // Pre-check: what the push leaves out, and what uses it. Asking changes nothing.
      const usage = await client.post(`/api/management/v1/spaces/${space.id}/schemas/left-out`, { data: { schemas: [page()] } });
      expect(usage.status(), await usage.text()).toBe(200);
      const leftOut = (await usage.json()) as { id: string; usage: { contents: unknown } }[];
      expect(leftOut.map(it => it.id)).toEqual(['landing', 'legacy']);
      expect(leftOut[0].usage.contents).toEqual({ count: 1, first: [{ name: 'Home', fullSlug: 'home' }] });
      expect([...(await stored(api, space.id)).keys()].sort()).toEqual(['landing', 'legacy', 'page']);

      // Action: a push that asks for both. Post-check: only the unused one is gone, and the document can still be read.
      const response = await push(client, space.id, { schemas: [page()], deleteUnused: ['landing', 'legacy'] });
      expect(response.status(), await response.text()).toBe(200);
      expect(await response.json()).toMatchObject({ ids: { deleted: ['legacy'] }, kept: [{ id: 'landing' }] });
      const after = await stored(api, space.id);
      expect([...after.keys()].sort()).toEqual(['landing', 'page']);
      expect(after.get('landing')?.fields).toMatchObject(landing);
    } finally {
      await client.dispose();
    }
  });

  test('refuses an invalid push: the pre-5.0.0 body, a block field without schemas, a missing reference', async ({
    api,
    space,
    playwright,
    baseURL,
  }) => {
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      const old = await client.post(`/api/management/v1/spaces/${space.id}/schemas`, { data: { type: 'upsert', schemas: [page()] } });
      expect(old.status()).toBe(400);
      expect((await old.json()).message).toBe('Bad request body');
      const noBlocks = await push(client, space.id, { schemas: [page([{ name: 'body', kind: 'schemas', schemas: [] }])] });
      expect(noBlocks.status()).toBe(400);
      const missing = await push(client, space.id, {
        schemas: [page([{ name: 'body', kind: 'schemas', schemas: ['gone'] }])],
      });
      expect(missing.status()).toBe(400);
      expect(await missing.text()).toContain('gone');
      expect((await stored(api, space.id)).size).toBe(0);
    } finally {
      await client.dispose();
    }
  });

  test("the OpenAPI document describes the space's schemas", async ({ api, space, playwright, baseURL }) => {
    await api.createSchema(space.id, { name: 'card', type: 'node', fields: [{ name: 'heading', kind: 'text' }] });
    await api.createSchema(space.id, {
      name: 'landing',
      type: 'root',
      fields: [
        { name: 'title', kind: 'text', required: true },
        { name: 'body', kind: 'schemas', schemas: ['card'] },
      ],
    });
    const client = await managementClient(api, space.id, playwright, baseURL);
    try {
      const response = await client.get(`/api/management/v1/spaces/${space.id}/open-api`);
      expect(response.status()).toBe(200);
      const document = (await response.json()) as {
        openapi: string;
        components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
      };
      expect(document.openapi).toMatch(/^3\.0\./);
      expect(document.components.schemas).toHaveProperty('Landing');
      expect(document.components.schemas).toHaveProperty('Card');
      expect(Object.keys(document.components.schemas['Landing'].properties ?? {})).toEqual(expect.arrayContaining(['title', 'body']));
      const discriminator = (id: string, component: string) => ({
        discriminator: { propertyName: '_schema', mapping: { [id]: `#/components/schemas/${component}` } },
      });
      expect(document.components.schemas['Landing'].properties).toMatchObject({ body: { items: discriminator('card', 'Card') } });
      expect(document.components.schemas['LocalessContentData']).toMatchObject(discriminator('landing', 'Landing'));
    } finally {
      await client.dispose();
    }
  });
});
