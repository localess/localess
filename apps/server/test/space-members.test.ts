import { SPACE_ROLES } from '@localess/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { spaceMembers, spaces, users } from '../src/infra/database/schema.js';
import { EventService } from '../src/infra/events/event.service.js';
import { S1, S2 } from './ids.js';
import { api, createTestApp, createUser, insertSpace, login, TestApp, userWithAccess } from './test-app.js';

const en = { id: 'en', name: 'English' };
const A = `/api/app/spaces/${S1}`;
const B = `/api/app/spaces/${S2}`;

/** Who may open which space, and how roles in one are given: Space Settings → Members and Admin → Users. */
describe('app API: roles per space', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  /** Space admin of space A, no role anywhere else. */
  let owner: ReturnType<typeof api>;
  let ownerId: string;

  beforeAll(async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '1000';
    t = await createTestApp();
    await insertSpace(t.db, { id: S1, name: 'Alpha', locales: [en] });
    await insertSpace(t.db, { id: S2, name: 'Beta', locales: [en] });
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    const user = await createUser(t, {
      email: 'owner@example.com',
      password: 'secret1',
      role: null,
      spaceMembers: [{ spaceId: S1, role: 'space_admin' }],
    });
    ownerId = user.id;
    owner = api(t, await login(t, 'owner@example.com', 'secret1'));
  });

  afterAll(() => t?.close());

  let n = 0;
  /** A signed-in user of their own for a test. */
  const newUser = async (access: Omit<Parameters<typeof createUser>[1], 'email' | 'password'> = {}) => {
    const email = `user-${++n}@example.com`;
    const { id } = await createUser(t, { email, password: 'secret1', ...access });
    return { id, email, client: api(t, await login(t, email, 'secret1')) };
  };
  const rows = (userId: string) =>
    t.db.select({ spaceId: spaceMembers.spaceId, role: spaceMembers.role }).from(spaceMembers).where(eq(spaceMembers.userId, userId));

  describe('a space the user has no role in', () => {
    it('answers every kind of route as a space that does not exist: same status, same body', async () => {
      const id = newUuid();
      const calls: ((space: string) => Promise<{ statusCode: number; body: string }>)[] = [
        space => owner.get(space),
        space => owner.patch(space, { name: 'Taken' }),
        space => owner.delete(space),
        space => owner.get(`${space}/overview`),
        space => owner.get(`${space}/contents`),
        space => owner.get(`${space}/contents/${id}`),
        space => owner.post(`${space}/contents`, { kind: 'folder', name: 'x', slug: 'x' }),
        space => owner.get(`${space}/translations`),
        space => owner.post(`${space}/translations/publish`),
        space => owner.delete(`${space}/translations`),
        space => owner.post(`${space}/translate`, { sourceLocale: 'en', targetLocale: 'de', content: 'x' }),
        space => owner.get(`${space}/plugins/unsplash/random`),
        space => owner.get(`${space}/schemas`),
        space => owner.get(`${space}/assets`),
        space => owner.post(`${space}/translations/import`, { locale: 'en', values: {}, replace: true }),
        space => owner.get(`${space}/tokens`),
        space => owner.post(`${space}/temporary-tokens`),
        space => owner.get(`${space}/webhooks`),
        space => owner.get(`${space}/members`),
        space => owner.post(`${space}/members`, { email: 'owner@example.com', role: 'space_admin' }),
        space => owner.get(`${space}/events`),
        // The role comes before the body: nothing tells a real space by the way it refuses one.
        space => owner.post(`${space}/translations`, { nonsense: true }),
      ];
      for (const [index, call] of calls.entries()) {
        const hidden = await call(B);
        const unknown = await call(`/api/app/spaces/${newUuid()}`);
        expect(hidden.statusCode, `call ${index}`).toBe(404);
        expect(JSON.parse(hidden.body), `call ${index}`).toEqual({ statusCode: 404, error: 'Not Found', message: 'Space not found' });
        expect([unknown.statusCode, unknown.body], `call ${index}`).toEqual([hidden.statusCode, hidden.body]);
      }
      expect((await owner.get('/api/app/spaces/not-a-uuid/contents')).json()).toMatchObject({ message: 'Space not found' });
      expect(await rows(ownerId)).toEqual([{ spaceId: S1, role: 'space_admin' }]);
    });

    it('is not in the list of spaces, which names the role in each', async () => {
      expect((await owner.get('/api/app/spaces/names')).json()).toEqual([{ id: S1, name: 'Alpha', role: 'space_admin' }]);
      const { client } = await newUser({ role: 'viewer', spaceMembers: [{ spaceId: S2, role: 'editor' }] });
      expect((await client.get('/api/app/spaces/names')).json()).toEqual([
        { id: S1, name: 'Alpha', role: 'viewer' },
        { id: S2, name: 'Beta', role: 'editor' },
      ]);
      // A lower role in a space has no effect.
      const { client: developer } = await newUser({ role: 'developer', spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
      expect((await developer.get('/api/app/spaces/names')).json().map((it: { role: string }) => it.role)).toEqual([
        'developer',
        'developer',
      ]);
    });
  });

  describe('Space Settings → Members', () => {
    it('lists everyone with access: by a role in all spaces, or in this one, showing only their row here', async () => {
      const both = await newUser({
        role: 'viewer',
        spaceMembers: [
          { spaceId: S1, role: 'editor' },
          { spaceId: S2, role: 'developer' },
        ],
      });
      const elsewhere = await newUser({ role: null, spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
      const nowhere = await newUser({ role: null });
      const page = (await owner.get(`${A}/members?size=100`)).json();
      const byId = new Map(page.items.map((it: { id: string }) => [it.id, it]));
      expect(page.total).toBe(page.items.length);
      expect(byId.get(both.id)).toMatchObject({ role: 'viewer', spaceMembers: [{ spaceId: S1, role: 'editor' }] });
      expect(byId.get(ownerId)).toMatchObject({ email: 'owner@example.com', spaceMembers: [{ spaceId: S1, role: 'space_admin' }] });
      expect(byId.get(ownerId)).not.toHaveProperty('role');
      expect(byId.has(elsewhere.id)).toBe(false);
      expect(byId.has(nowhere.id)).toBe(false);
      const found = (await owner.get(`${A}/members?search=admin@example`)).json();
      expect(found).toMatchObject({ total: 1, items: [{ email: 'admin@example.com', role: 'admin', spaceMembers: [] }] });
    });

    it('pages and sorts by email and name', async () => {
      const emails = async (query: string) =>
        (await owner.get(`${A}/members?${query}`)).json().items.map((it: { email: string }) => it.email) as string[];
      const all = await emails('size=100');
      expect(all).toEqual([...all].sort());
      expect([...(await emails('size=1')), ...(await emails('size=1&page=1'))]).toEqual(all.slice(0, 2));
      expect(await emails('size=100&direction=desc')).toEqual([...all].reverse());
      expect((await owner.get(`${A}/members?sort=role`)).statusCode).toBe(400);
    });

    it('adds a user by email, changes and removes the role; each applies on their next request', async () => {
      const { id, email, client } = await newUser();
      expect((await client.get(`${A}/contents`)).statusCode).toBe(404);

      const added = await owner.post(`${A}/members`, { email: email.toUpperCase(), role: 'viewer' });
      expect(added.statusCode, added.body).toBe(201);
      expect(added.json()).toMatchObject({ id, email, spaceMembers: [{ spaceId: S1, userId: id, role: 'viewer' }] });
      expect((await client.get(`${A}/contents`)).statusCode).toBe(200);
      expect((await client.post(`${A}/translations/publish`)).statusCode).toBe(403);
      expect((await client.get(`${B}/contents`)).statusCode).toBe(404);

      expect((await owner.put(`${A}/members/${id}`, { role: 'editor' })).json()).toMatchObject({ spaceMembers: [{ role: 'editor' }] });
      expect((await client.post(`${A}/translations/publish`)).statusCode).toBe(204);

      expect((await owner.delete(`${A}/members/${id}`)).statusCode).toBe(204);
      expect((await client.get(`${A}/contents`)).statusCode).toBe(404);
      expect((await client.get('/api/app/spaces/names')).json()).toEqual([]);
    });

    it('refuses an unknown email (404), one who has a role here (409), admin as a role (400), and who is no member (404)', async () => {
      const { id, email } = await newUser({ role: 'viewer' });
      const unknown = await owner.post(`${A}/members`, { email: 'nobody@example.com', role: 'viewer' });
      expect([unknown.statusCode, unknown.json().message]).toEqual([404, 'No user has this email']);
      expect((await owner.post(`${A}/members`, { email: 'user', role: 'viewer' })).statusCode).toBe(400);
      expect((await owner.post(`${A}/members`, { email, role: 'admin' })).statusCode).toBe(400);
      // A role in all spaces is no member's: there is nothing to change or remove here.
      expect((await owner.put(`${A}/members/${id}`, { role: 'editor' })).statusCode).toBe(404);
      expect((await owner.delete(`${A}/members/${id}`)).statusCode).toBe(404);
      expect((await owner.post(`${A}/members`, { email, role: 'editor' })).statusCode).toBe(201);
      expect((await owner.post(`${A}/members`, { email, role: 'viewer' })).statusCode).toBe(409);
      expect(await rows(id)).toEqual([{ spaceId: S1, role: 'editor' }]);
    });

    it('two adds of one user at once: one row, the other a 409', async () => {
      const { id, email } = await newUser();
      const answers = await Promise.all(SPACE_ROLES.map(role => owner.post(`${A}/members`, { email, role })));
      expect(answers.map(it => it.statusCode).sort()).toEqual([201, 409, 409, 409]);
      expect(await rows(id)).toHaveLength(1);
    });

    it('a space admin manages their own space only: no other space, no accounts', async () => {
      const { id } = await newUser({ role: null, spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
      expect((await owner.put(`${B}/members/${id}`, { role: 'editor' })).statusCode).toBe(404);
      expect((await owner.delete(`${B}/members/${id}`)).statusCode).toBe(404);
      expect((await owner.get('/api/app/users')).statusCode).toBe(403);
      expect((await owner.patch(`/api/app/users/${ownerId}`, { role: 'admin' })).statusCode).toBe(403);
      expect((await owner.post('/api/app/spaces', { name: 'Mine' })).statusCode).toBe(403);
      expect(await rows(id)).toEqual([{ spaceId: S2, role: 'viewer' }]);
    });

    it('a space admin may give up their own role', async () => {
      const { id, client } = await newUser({ role: null, spaceMembers: [{ spaceId: S2, role: 'space_admin' }] });
      expect((await client.put(`${B}/members/${id}`, { role: 'viewer' })).statusCode).toBe(200);
      expect((await client.get(`${B}/members`)).statusCode).toBe(403);
    });
  });

  describe('Admin → Users', () => {
    it('creates a user with roles in single spaces, and answers them with their spaces', async () => {
      const created = await admin.post('/api/app/users', {
        email: 'freelancer@example.com',
        spaceMembers: [{ spaceId: S2, role: 'editor' }],
      });
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json()).toMatchObject({ spaceMembers: [{ spaceId: S2, role: 'editor', space: { name: 'Beta' } }] });
      expect(created.json()).not.toHaveProperty('role');
      const [item] = (await admin.get('/api/app/users?search=freelancer')).json().items;
      expect(item.spaceMembers).toMatchObject([{ role: 'editor', space: { name: 'Beta' } }]);
    });

    it('replaces the whole list on a change, keeps it when left out, and leaves an unchanged row alone', async () => {
      const { id } = await newUser({ role: null, spaceMembers: [{ spaceId: S1, role: 'editor' }] });
      const { id: url } = { id: `/api/app/users/${id}` };
      const stored = async () => (await t.db.select().from(spaceMembers).where(eq(spaceMembers.userId, id))).find(it => it.spaceId === S1);
      const before = await stored();
      expect((await admin.patch(url, { role: 'viewer' })).json()).toMatchObject({ role: 'viewer', spaceMembers: [{ spaceId: S1 }] });
      const both = [
        { spaceId: S1, role: 'editor' },
        { spaceId: S2, role: 'space_admin' },
      ];
      expect((await admin.patch(url, { role: 'viewer', spaceMembers: both })).json().spaceMembers).toMatchObject(both);
      expect(await stored()).toEqual(before);
      await admin.patch(url, { role: 'viewer', spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
      expect(await rows(id)).toEqual([{ spaceId: S2, role: 'viewer' }]);
      await admin.patch(url, { role: 'viewer', spaceMembers: [] });
      expect(await rows(id)).toEqual([]);
    });

    it('refuses a space named twice, or one that does not exist (400), and changes nothing of the user', async () => {
      const { id } = await newUser({ role: 'viewer', spaceMembers: [{ spaceId: S1, role: 'editor' }] });
      const missing = newUuid();
      for (const members of [
        [
          { spaceId: S1, role: 'viewer' },
          { spaceId: S1, role: 'editor' },
        ],
        [
          { spaceId: S1, role: 'viewer' },
          { spaceId: missing, role: 'editor' },
        ],
      ]) {
        const response = await admin.patch(`/api/app/users/${id}`, { role: 'developer', spaceMembers: members });
        expect(response.statusCode, response.body).toBe(400);
      }
      expect(await rows(id)).toEqual([{ spaceId: S1, role: 'editor' }]);
      expect((await t.db.select().from(users).where(eq(users.id, id)))[0].role).toBe('viewer');
      const add = await admin.post('/api/app/users', { email: 'rolled@example.com', spaceMembers: [{ spaceId: missing, role: 'viewer' }] });
      expect(add.statusCode).toBe(400);
      expect(add.json().message).toBe(`Space ${missing} does not exist`);
      expect(await t.db.$count(users, eq(users.email, 'rolled@example.com'))).toBe(0);
    });

    it('a space role never counts as an admin: the last one still stays', async () => {
      const [{ id }] = await t.db.select().from(users).where(eq(users.email, 'admin@example.com'));
      const response = await admin.patch(`/api/app/users/${id}`, { role: null, spaceMembers: [{ spaceId: S1, role: 'space_admin' }] });
      expect(response.statusCode).toBe(409);
      expect(await rows(id)).toEqual([]);
    });
  });

  it('either way of giving a role tells the user, and the space', async () => {
    const { id, email } = await newUser();
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    const published = () => {
      const events = publish.mock.calls.map(([event]) => event);
      publish.mockClear();
      return events;
    };
    const own = { spaceId: null, entity: 'users', id, op: 'updated' };
    const inSpace = (spaceId: string, op: string) => ({ spaceId, entity: 'space_members', id, op });
    await owner.post(`${A}/members`, { email, role: 'viewer' });
    expect(published()).toEqual([own, inSpace(S1, 'created')]);
    await owner.put(`${A}/members/${id}`, { role: 'editor' });
    expect(published()).toEqual([own, inSpace(S1, 'updated')]);
    await admin.patch(`/api/app/users/${id}`, { role: null, spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
    expect(published()).toEqual(expect.arrayContaining([own, inSpace(S1, 'deleted'), inSpace(S2, 'created')]));
    // Nothing of the space changed: only the user's own event.
    await admin.patch(`/api/app/users/${id}`, { role: 'viewer', spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
    expect(published()).toEqual([own]);
    publish.mockRestore();
  });

  it('a deleted user is told to the spaces they had a role in, and to no other', async () => {
    const both = await newUser({ role: 'viewer', spaceMembers: [S1, S2].map(spaceId => ({ spaceId, role: 'editor' })) });
    const one = await newUser({ role: null, spaceMembers: [{ spaceId: S2, role: 'viewer' }] });
    const everywhere = await newUser({ role: 'editor' });
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    for (const { id, spaceIds } of [
      { id: both.id, spaceIds: [S1, S2] },
      { id: one.id, spaceIds: [S2] },
      { id: everywhere.id, spaceIds: [] },
    ]) {
      publish.mockClear();
      expect((await admin.delete(`/api/app/users/${id}`)).statusCode).toBe(204);
      const events = publish.mock.calls.map(([event]) => event);
      expect(events).toHaveLength(1 + spaceIds.length);
      expect(events).toEqual(
        expect.arrayContaining([
          { spaceId: null, entity: 'users', id, op: 'deleted' },
          ...spaceIds.map(spaceId => ({ spaceId, entity: 'space_members', id, op: 'deleted' })),
        ]),
      );
    }
    // Refused: nothing is told.
    publish.mockClear();
    expect((await admin.delete(`/api/app/users/${both.id}`)).statusCode).toBe(404);
    expect(publish).not.toHaveBeenCalled();
    publish.mockRestore();
  });

  it('a user deleted while a space adds them: every role added is told as gone, none stays', async () => {
    const publish = vi.spyOn(t.app.get(EventService), 'publish');
    for (let i = 0; i < 10; i++) {
      const { id, email } = await newUser();
      publish.mockClear();
      const [added, deleted] = await Promise.all([
        owner.post(`${A}/members`, { email, role: 'viewer' }),
        admin.delete(`/api/app/users/${id}`),
      ]);
      expect(deleted.statusCode).toBe(204);
      // Added, or not found: before the delete, or after it (also between adding and answering).
      expect([201, 404]).toContain(added.statusCode);
      const told = publish.mock.calls.map(([event]) => event).filter(it => it.entity === 'space_members' && it.id === id);
      const createdFirst = told.some(it => it.op === 'created');
      expect(told.map(it => it.op).sort()).toEqual(createdFirst ? ['created', 'deleted'] : []);
      expect(await rows(id)).toEqual([]);
    }
    publish.mockRestore();
  });

  it('go with the user, and with the space', async () => {
    const { id } = await newUser({ role: null, spaceMembers: [{ spaceId: S1, role: 'viewer' }] });
    expect((await admin.delete(`/api/app/users/${id}`)).statusCode).toBe(204);
    expect(await rows(id)).toEqual([]);

    const space = (await admin.post('/api/app/spaces', { name: 'Gone' })).json().id as string;
    const member = await newUser({ role: null, spaceMembers: [{ spaceId: space, role: 'space_admin' }] });
    expect((await admin.delete(`/api/app/spaces/${space}`)).statusCode).toBe(204);
    expect(await t.db.$count(spaces, eq(spaces.id, space))).toBe(0);
    expect(await t.db.$count(spaceMembers, and(eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, member.id)))).toBe(0);
    expect((await member.client.get(`/api/app/spaces/${space}`)).statusCode).toBe(404);
  });
});
