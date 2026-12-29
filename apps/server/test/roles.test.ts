import { SPACE_ROLES, type UserRole } from '@localess/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { api, createTestApp, TestApp, userWithAccess } from './test-app.js';

/**
 * One route per role list (`@localess/shared` roles.ts), tried by every role: who gets in and who gets 403. Each role is
 * held in every way it can be given: in all spaces (`viewer`), in this space alone (`viewer here`), and in this space on
 * top of a lower one in all (`viewer up to editor`). The other suites test what each route does; this one that the lists
 * are the ones the docs promise.
 */
describe('app API: roles', () => {
  let t: TestApp;
  const as = new Map<string, ReturnType<typeof api>>();
  let spaceId: string;
  let base: string;
  let translationId: string;

  const EVERYWHERE: UserRole[] = ['admin', 'space_admin', 'developer', 'editor', 'viewer'];

  beforeAll(async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '1000';
    t = await createTestApp();
    const add = async (name: string, access: Parameters<typeof userWithAccess>[2]) =>
      as.set(name, api(t, await userWithAccess(t, `${name.replaceAll(' ', '-')}@example.com`, access)));
    await add('admin', { role: 'admin' });
    spaceId = (await as.get('admin')!.post('/api/app/spaces', { name: 'Roles' })).json().id;
    base = `/api/app/spaces/${spaceId}`;
    translationId = (await as.get('admin')!.post(`${base}/translations`, { key: 'hello', locales: { en: 'Hello' } })).json().id;
    for (const role of EVERYWHERE.slice(1)) await add(role, { role });
    for (const role of SPACE_ROLES) {
      await add(`${role} here`, { role: null, spaceMembers: [{ spaceId, role }] });
      await add(`viewer up to ${role}`, { role: 'viewer', spaceMembers: [{ spaceId, role }] });
      // A lower role here takes nothing away.
      await add(`${role} down to viewer`, { role, spaceMembers: [{ spaceId, role: 'viewer' }] });
    }
    await add('none', { role: null });
  });

  afterAll(() => t?.close());

  type Request = (client: ReturnType<typeof api>, index: number) => Promise<{ statusCode: number }>;

  /** Every user who has one of `roles` in the space, however it was given. */
  const holders = (roles: UserRole[]) =>
    [...as.keys()].filter(
      name => name !== 'none' && roles.some(role => new RegExp(`^${role}( here| down to viewer)?$|up to ${role}$`).test(name)),
    );

  /** The users that got past the role check (neither 403 nor, without a role in the space, 404) for `request`. */
  const allowed = async (request: Request) => {
    const passed: string[] = [];
    for (const [index, [name, client]] of [...as].entries()) {
      const { statusCode } = await request(client, index);
      if (name === 'none') expect(statusCode).toBe(404);
      else if (statusCode !== 403) passed.push(name);
    }
    return passed;
  };

  it('names every way to hold a role', () => {
    expect(holders(['editor'])).toEqual(['editor', 'editor here', 'viewer up to editor', 'editor down to viewer']);
    expect(holders(EVERYWHERE)).toHaveLength(as.size - 1);
  });

  it('ANY_ROLE reads a space and what is in it; a user without a role gets the 404 of an unknown space', async () => {
    const readers = holders(EVERYWHERE);
    for (const path of ['', '/overview', '/contents', '/translations', '/schemas', '/assets', '/locales', '/environments', '/tasks/active'])
      expect(await allowed(client => client.get(`${base}${path}`)), path).toEqual(readers);
  });

  it('CONTENT_WRITERS edit contents, assets and translations, publish, translate and follow tasks', async () => {
    const writers = holders(['admin', 'space_admin', 'developer', 'editor']);
    expect(await allowed((client, i) => client.post(`${base}/translations`, { key: `key-${i}`, locales: {} }))).toEqual(writers);
    expect(await allowed(client => client.put(`${base}/translations/${translationId}/locales/en`, { value: 'Hi' }))).toEqual(writers);
    expect(await allowed((client, i) => client.post(`${base}/assets/folders`, { name: `folder-${i}` }))).toEqual(writers);
    expect(await allowed(client => client.post(`${base}/translations/publish`))).toEqual(writers);
    expect(await allowed(client => client.post(`${base}/translate`, {}))).toEqual(writers);
    expect(await allowed(client => client.get(`${base}/plugins/unsplash/search`))).toEqual(writers);
    expect(await allowed(client => client.get(`${base}/tasks`))).toEqual(writers);
    expect(await allowed(client => client.post(`${base}/temporary-tokens`))).toEqual(writers);
  });

  it('DEVELOPERS change schemas, and export translations', async () => {
    const developers = holders(['admin', 'space_admin', 'developer']);
    expect(await allowed((client, i) => client.post(`${base}/schemas`, { name: `schema${i}`, type: 'root' }))).toEqual(developers);
    expect(await allowed(client => client.get(`${base}/translations/export/en`))).toEqual(developers);
    expect(await allowed(client => client.post(`${base}/tasks`, { kind: 'translation_export' }))).toEqual(developers);
  });

  it('SPACE_ADMINS change Space Settings, tokens, webhooks and members, and delete every translation', async () => {
    const spaceAdmins = holders(['admin', 'space_admin']);
    expect(await allowed(client => client.patch(base, { name: 'Roles' }))).toEqual(spaceAdmins);
    expect(await allowed(client => client.put(`${base}/default-locale`, { defaultLocaleId: 'en' }))).toEqual(spaceAdmins);
    expect(await allowed(client => client.post(`${base}/locales`, { localeId: 'de' }))).toEqual(spaceAdmins);
    expect(await allowed(client => client.post(`${base}/environments`, { name: 'E', url: 'https://example.com' }))).toEqual(spaceAdmins);
    for (const path of ['/tokens', '/webhooks', '/members'])
      expect(await allowed(client => client.get(`${base}${path}`)), path).toEqual(spaceAdmins);
    expect(await allowed(client => client.post(`${base}/tasks`, { kind: 'asset_regen_metadata' }))).toEqual(spaceAdmins);
    expect(await allowed(client => client.delete(`${base}/translations`))).toEqual(spaceAdmins);
  });

  it('ADMINS create and delete spaces and manage users: no role in a space is enough', async () => {
    const admins = async (request: Request) => {
      const passed: string[] = [];
      for (const [index, [name, client]] of [...as].entries()) if ((await request(client, index)).statusCode !== 403) passed.push(name);
      return passed;
    };
    expect(await admins((client, i) => client.post('/api/app/spaces', { name: `Space ${i}` }))).toEqual(['admin']);
    expect(await admins(client => client.get('/api/app/spaces'))).toEqual(['admin']);
    expect(await admins(client => client.get('/api/app/users'))).toEqual(['admin']);
    for (const [name, client] of as) {
      if (name !== 'admin') expect((await client.delete(base)).statusCode, name).toBe(name === 'none' ? 404 : 403);
    }
    expect((await as.get('admin')!.delete(base)).statusCode).toBe(204);
  });
});
