import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashToken } from '../src/auth/utils/token-hash.js';
import { temporaryTokens, tokens } from '../src/infra/database/schema.js';
import { C, EMPTY_SPACE, S1 } from './ids.js';
import { seedContent, seedSpace, seedTranslations, TOKEN_DRAFT } from './seed.js';
import { api, createTestApp, createUser, insertSpace, login, TestApp, userWithAccess } from './test-app.js';

const HOUR = 60 * 60 * 1000;
const EXPIRED = '{"message":"This link has expired. Open it again from Localess.","status":"UNAUTHENTICATED"}';

/** What the app's own links into the CDN API carry (Links, Draft JSON, Published JSON): a token per link, for an hour. */
describe('temporary tokens', () => {
  let t: TestApp;
  let admin: ReturnType<typeof api>;
  let editor: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;

  beforeAll(async () => {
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

  it('gives those who write contents a new value per link, for an hour; a viewer gets none', async () => {
    const before = Date.now();
    const [first, second] = [await editor.post(base), await editor.post(base)];

    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ token: expect.stringMatching(/^tmp_[A-Za-z0-9]{38}$/), expiresAt: expect.any(String) });
    expect(first.headers['cache-control']).toBe('no-store');
    const lasts = Date.parse(first.json().expiresAt) - before;
    expect(lasts).toBeGreaterThanOrEqual(HOUR);
    expect(lasts).toBeLessThan(HOUR + 10_000);
    expect(second.json().token).not.toBe(first.json().token);
    expect((await viewer.post(base)).statusCode).toBe(403);
    expect((await admin.post(`/api/app/spaces/${EMPTY_SPACE.replace(/.$/, 'f')}/temporary-tokens`)).statusCode).toBe(404);
  });

  it('keeps only the hash, and is no token of the list', async () => {
    const listed = await t.db.$count(tokens);
    const value = await newToken();
    expect(JSON.stringify(await rowOf(value))).not.toContain(value);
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
});
