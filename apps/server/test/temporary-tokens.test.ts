import type { SpaceRole } from '@localess/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashToken } from '../src/auth/utils/token-hash.js';
import { temporaryTokens, tokens } from '../src/infra/database/schema.js';
import { C, EMPTY_SPACE, S1 } from './ids.js';
import { seedContent, seedSpace, seedTranslations, TOKEN_DRAFT } from './seed.js';
import { api, createTestApp, createUser, insertSpace, login, TestApp, userWithAccess } from './test-app.js';

const HOUR = 60 * 60 * 1000;
const EXPIRED = '{"message":"This link has expired. Open it again from Localess.","status":"UNAUTHENTICATED"}';

/** What the app's own links into the CDN API carry (Links, Draft JSON, Published JSON): the user's token, for an hour. */
describe('temporary tokens', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;

  beforeAll(async () => {
    process.env['LOCALESS_LOGIN_RATE_LIMIT'] = '1000';
    t = await createTestApp();
    await seedSpace(t);
    await seedContent(t);
    await seedTranslations(t);
    await insertSpace(t.db, { id: EMPTY_SPACE, name: 'Empty', locales: [{ id: 'en', name: 'English' }] });
    admin = api(t, await userWithAccess(t, 'admin@example.com', { role: 'admin' }));
    editor = api(t, await userWithAccess(t, 'editor@example.com', { role: 'editor' }));
    viewer = api(t, await userWithAccess(t, 'viewer@example.com', { role: 'viewer' }));
  });
  afterAll(() => t?.close());

  const base = `/api/app/spaces/${S1}/temporary-tokens`;
  const cdn = `/api/cdn/v1/spaces/${S1}`;
  const get = (url: string, headers: Record<string, string> = {}) => t.request({ method: 'GET', url, headers });
  const newToken = async (client = editor): Promise<string> => (await client.post(base)).json().token;
  const rowOf = async (value: string) =>
    (
      await t.db
        .select()
        .from(temporaryTokens)
        .where(eq(temporaryTokens.tokenHash, hashToken(value)))
    )[0];

  it('gives those who write contents a token for an hour; a viewer gets none', async () => {
    const before = Date.now();
    const first = await editor.post(base);

    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ token: expect.stringMatching(/^tmp_[A-Za-z0-9]{38}$/), expiresAt: expect.any(String) });
    expect(first.headers['cache-control']).toBe('no-store');
    const lasts = Date.parse(first.json().expiresAt) - before;
    expect(lasts).toBeGreaterThanOrEqual(HOUR);
    expect(lasts).toBeLessThan(HOUR + 10_000);
    expect((await viewer.post(base)).statusCode).toBe(403);
    expect((await admin.post(`/api/app/spaces/${EMPTY_SPACE.replace(/.$/, 'f')}/temporary-tokens`)).statusCode).toBe(404);
  });

  describe('is given again until 15 minutes before it expires', () => {
    let next = 0;
    /** An editor of their own, with no token yet. */
    const newEditor = async () => {
      const email = `again${next++}@example.com`;
      const { id } = await createUser(t, { email, password: 'secret1', role: 'editor' });
      return { id, client: api(t, await login(t, email, 'secret1')) };
    };
    const rowsOf = (userId: string) => t.db.select().from(temporaryTokens).where(eq(temporaryTokens.userId, userId));
    const MINUTE = 60 * 1000;
    const expiresIn = (value: string, ms: number) =>
      t.db
        .update(temporaryTokens)
        .set({ expiresAt: new Date(Date.now() + ms) })
        .where(eq(temporaryTokens.tokenHash, hashToken(value)));
    const status = async (value: string) => (await get(`${cdn}/links?token=${value}`)).statusCode;

    it('the same value with the same end, then a new one beside it, which is given from then on', async () => {
      const { id, client } = await newEditor();
      const first = (await client.post(base)).json();
      expect((await client.post(base)).json()).toEqual(first);

      await expiresIn(first.token, 16 * MINUTE);
      expect(await newToken(client)).toBe(first.token);

      await expiresIn(first.token, 14 * MINUTE);
      const second = (await client.post(base)).json();
      expect(second.token).not.toBe(first.token);
      expect(Date.parse(second.expiresAt)).toBeGreaterThan(Date.now() + 59 * MINUTE);
      expect(await newToken(client)).toBe(second.token);
      // Links opened with the first go on to its end.
      expect([await status(first.token), await status(second.token)]).toEqual([302, 302]);
      expect(await rowsOf(id)).toHaveLength(2);
    });

    it('never an expired one', async () => {
      const { client } = await newEditor();
      const first = await newToken(client);
      await expiresIn(first, -1);
      const second = await newToken(client);
      expect(second).not.toBe(first);
      expect([await status(first), await status(second)]).toEqual([401, 302]);
    });

    it('one for links opened at once', async () => {
      const { id, client } = await newEditor();
      const values = await Promise.all(Array.from({ length: 5 }, () => newToken(client)));
      expect(new Set(values).size).toBe(1);
      expect(await rowsOf(id)).toHaveLength(1);
    });

    it("each user's own, and one for each space", async () => {
      const [one, other] = [await newEditor(), await newEditor()];
      const inOther = (await one.client.post(`/api/app/spaces/${EMPTY_SPACE}/temporary-tokens`)).json().token;
      const values = [await newToken(one.client), await newToken(other.client), inOther];
      expect(new Set(values).size).toBe(3);
      expect(await status(inOther)).toBe(401);
    });
  });

  it('is no token of the list', async () => {
    const listed = await t.db.$count(tokens);
    const value = await newToken();
    expect(await rowOf(value)).toMatchObject({ token: value });
    expect(await t.db.$count(tokens)).toBe(listed);
    expect((await admin.get(`/api/app/spaces/${S1}/tokens?size=100`)).body).not.toContain('tmp_');
  });

  it('reads drafts and published on every CDN route, and no cache keeps an answer', async () => {
    const token = await newToken();
    for (const path of ['links', `contents/${C.home}`, 'contents/slugs/home', 'translations/en'])
      for (const version of ['', '&version=draft']) {
        const redirect = await get(`${cdn}/${path}?token=${token}${version}`);
        expect(redirect.statusCode, `${path}${version}`).toBe(302);
        expect(redirect.headers['cache-control']).toBe('no-store');
        const answer = await get(redirect.headers.location as string);
        expect(answer.statusCode, `${path}${version}`).toBe(200);
        expect(answer.headers['cache-control']).toBe('no-store');
      }
    // Refusals too: without it a 404 is cached for ten minutes.
    const missing = await get(`${cdn}/contents/${EMPTY_SPACE}?token=${token}`);
    expect([missing.statusCode, missing.headers['cache-control']]).toEqual([404, 'no-store']);
    // The space's own tokens are cached as before.
    const own = await get(`${cdn}/links?token=${TOKEN_DRAFT}&version=draft`);
    expect((await get(own.headers.location as string)).headers['cache-control']).toBe('public, max-age=604800, s-maxage=604800');
  });

  it('answers an expired one, also under a link already followed, by saying so', async () => {
    const token = await newToken();
    const followed = (await get(`${cdn}/links?token=${token}&version=draft`)).headers.location as string;
    expect((await get(followed)).statusCode).toBe(200);
    await t.db
      .update(temporaryTokens)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(temporaryTokens.tokenHash, hashToken(token)));

    for (const url of [followed, `${cdn}/links?token=${token}`]) {
      const response = await get(url);
      expect([response.statusCode, response.body]).toEqual([401, EXPIRED]);
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('opens its own space only, and nothing of the Management API or the App API', async () => {
    const token = await newToken();
    expect((await get(`/api/cdn/v1/spaces/${EMPTY_SPACE}/links?token=${token}`)).statusCode).toBe(401);
    expect((await get(`/api/management/v1/spaces/${S1}/schemas`, { authorization: `Bearer ${token}` })).statusCode).toBe(401);
    expect((await get(`/api/app/spaces/${S1}?token=${token}`)).statusCode).toBe(401);
    // One character changed: refused by its checksum, as any other value.
    const changed = token.slice(0, 10) + (token[10] === 'a' ? 'b' : 'a') + token.slice(11);
    expect((await get(`${cdn}/links?token=${changed}`)).json().message).toBe('Missing or invalid API token');
  });

  it('ends with the account it was made for', async () => {
    const { id } = await createUser(t, { email: 'leaver@example.com', password: 'secret1', role: 'editor' });
    const token = await newToken(api(t, await login(t, 'leaver@example.com', 'secret1')));
    expect((await get(`${cdn}/links?token=${token}`)).statusCode).toBe(302);

    expect((await admin.delete(`/api/app/users/${id}`)).statusCode).toBe(204);

    expect((await get(`${cdn}/links?token=${token}`)).statusCode).toBe(401);
    expect(await rowOf(token)).toBeUndefined();
  });

  describe('ends once the user it was made for could no longer make one', () => {
    let next = 0;
    /** A user who opened a link: the token, and the status and body of the link now, reloaded and opened from the start. */
    const opened = async (access: Omit<Parameters<typeof createUser>[1], 'email' | 'password'>) => {
      const email = `opener${next++}@example.com`;
      const { id } = await createUser(t, { email, password: 'secret1', ...access });
      const token = await newToken(api(t, await login(t, email, 'secret1')));
      const link = `${cdn}/links?token=${token}&version=draft`;
      const followed = (await get(link)).headers.location as string;
      const read = async () => [await get(followed), await get(link)].map(it => [it.statusCode, it.statusCode === 401 ? it.body : '']);
      expect(await read()).toEqual(WORKS);
      return { id, read };
    };
    const WORKS = [
      [200, ''],
      [302, ''],
    ];
    const ENDED = [
      [401, EXPIRED],
      [401, EXPIRED],
    ];
    const members = `/api/app/spaces/${S1}/members`;
    const inSpace = (role: SpaceRole) => ({ role: null, spaceMembers: [{ spaceId: S1, role }] });

    it('removed from the space', async () => {
      const { id, read } = await opened(inSpace('editor'));
      expect((await admin.delete(`${members}/${id}`)).statusCode).toBe(204);
      expect(await read()).toEqual(ENDED);
    });

    it('removed from the space, with a role in another one only', async () => {
      const { id, read } = await opened({ role: null, spaceMembers: [S1, EMPTY_SPACE].map(spaceId => ({ spaceId, role: 'editor' })) });
      expect((await admin.delete(`${members}/${id}`)).statusCode).toBe(204);
      expect(await read()).toEqual(ENDED);
    });

    it('lowered to viewer', async () => {
      const { id, read } = await opened(inSpace('editor'));
      expect((await admin.put(`${members}/${id}`, { role: 'viewer' })).statusCode).toBe(200);
      expect(await read()).toEqual(ENDED);
    });

    it('disabled', async () => {
      const { id, read } = await opened({ role: 'editor' });
      expect((await admin.patch(`/api/app/users/${id}/status`, { disabled: true })).statusCode).toBeLessThan(300);
      expect(await read()).toEqual(ENDED);
    });

    it('not when the role they are left with still opens links', async () => {
      const lowered = await opened(inSpace('developer'));
      expect((await admin.put(`${members}/${lowered.id}`, { role: 'editor' })).statusCode).toBe(200);
      expect(await lowered.read()).toEqual(WORKS);

      const global = await opened({ ...inSpace('space_admin'), role: 'editor' });
      expect((await admin.delete(`${members}/${global.id}`)).statusCode).toBe(204);
      expect(await global.read()).toEqual(WORKS);
    });
  });
});
