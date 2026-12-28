import { TokenType } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { newUuid } from '../src/infra/database/id.js';
import { tokens } from '../src/infra/database/schema.js';
import { newApiToken } from '../src/shared/utils/api-token-format.js';
import { S1, S2 } from './ids.js';
import { tokenRow } from './seed.js';
import { api, createTestApp, createUser, insertSpace, login, TestApp, userWithAccess } from './test-app.js';

type Listed = { id: string; name: string; createdBy?: object };

/** Who created a token or last regenerated it, so who was shown its value, and whether they still manage the space. */
describe('app API: who created a token', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let adminId: string;
  let mia: ReturnType<typeof api>;
  let miaId: string;
  const base = `/api/app/spaces/${S1}/tokens`;
  const me = async (client: ReturnType<typeof api>): Promise<string> => (await client.get('/api/auth/me')).json().user.id;

  beforeAll(async () => {
    t = await createTestApp();
    const locales = [{ id: 'en', name: 'English' }];
    await insertSpace(t.db, { id: S1, name: 'Shop', locales });
    await insertSpace(t.db, { id: S2, name: 'Docs', locales });
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    adminId = await me(admin);
    const user = await createUser(t, {
      email: 'mia@example.com',
      displayName: 'Mia Berger',
      password: 'secret1',
      role: 'viewer',
      spaceMembers: [
        { spaceId: S1, role: 'space_admin' },
        { spaceId: S2, role: 'space_admin' },
      ],
    });
    miaId = user.id;
    mia = api(t, await login(t, 'mia@example.com', 'secret1'));
  });
  afterAll(() => t?.close());

  const create = async (client: ReturnType<typeof api>, name: string, type = 'management') =>
    (await client.post(base, { name, type })).json<Listed>();
  const list = async (query = ''): Promise<Listed[]> => (await admin.get(`${base}${query}`)).json().items;
  const creatorOf = async (id: string) => (await admin.get(`${base}/${id}`)).json().createdBy;
  const miaAs = (spaceAdmin: boolean, disabled = false) => ({
    id: miaId,
    email: 'mia@example.com',
    displayName: 'Mia Berger',
    disabled,
    spaceAdmin,
  });

  it('names the creator in every answer; editing the name changes nothing', async () => {
    const created = await create(mia, 'CI');
    expect(created.createdBy).toEqual(miaAs(true));
    expect((await list()).find(it => it.id === created.id)?.createdBy).toEqual(miaAs(true));
    const updated = await admin.put(`${base}/${created.id}`, { name: 'CI deploy' });
    expect(updated.json()).toMatchObject({ name: 'CI deploy', createdBy: miaAs(true) });
  });

  it('names whoever regenerated it: they were shown the new value', async () => {
    const { id } = await create(mia, 'Regenerated');
    const response = await admin.post(`${base}/${id}/regenerate`);
    expect(response.json().createdBy).toEqual({ id: adminId, email: 'admin@example.com', disabled: false, spaceAdmin: true });
    expect(await creatorOf(id)).toMatchObject({ id: adminId });
  });

  it('is left out where nobody is known: a token from before', async () => {
    await t.db.insert(tokens).values(tokenRow(S1, TokenType.PUBLIC, newApiToken(TokenType.PUBLIC), 'Old site'));
    expect((await list('?search=Old site'))[0]).not.toHaveProperty('createdBy');
  });

  it('finds the tokens of one creator, with the other filters', async () => {
    await create(mia, 'Website', 'public');
    const names = async (query: string) => (await list(query)).map(it => it.name).sort();
    expect(await names(`?createdById=${miaId}`)).toEqual(['CI deploy', 'Website']);
    expect(await names(`?createdById=${miaId}&type=management`)).toEqual(['CI deploy']);
    expect(await names(`?createdById=${newUuid()}`)).toEqual([]);
    expect((await admin.get(`${base}?createdById=mia`)).statusCode).toBe(400);
  });

  it('says when the creator no longer manages the space: a lower role, none, or a disabled account', async () => {
    const { id } = await create(mia, 'Left behind');
    const member = `/api/app/spaces/${S1}/members/${miaId}`;

    await admin.put(member, { role: 'editor' });
    expect(await creatorOf(id)).toEqual(miaAs(false));
    // Their role in another space says nothing about this one.
    expect((await admin.delete(member)).statusCode).toBe(204);
    expect(await creatorOf(id)).toEqual(miaAs(false));

    await admin.patch(`/api/app/users/${miaId}`, { role: 'space_admin' });
    expect(await creatorOf(id)).toEqual(miaAs(true));
    await admin.patch(`/api/app/users/${miaId}/status`, { disabled: true });
    expect(await creatorOf(id)).toEqual(miaAs(true, true));
  });

  it('forgets a deleted creator and keeps the token', async () => {
    const [row] = await t.db.select().from(tokens).where(eq(tokens.name, 'Left behind'));
    expect(row.createdById).toBe(miaId);
    expect((await admin.delete(`/api/app/users/${miaId}`)).statusCode).toBe(204);
    expect((await admin.get(`${base}/${row.id}`)).json()).toMatchObject({ name: 'Left behind' });
    expect(await creatorOf(row.id)).toBeUndefined();
  });
});
